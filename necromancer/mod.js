/* =========================================================
   RUNEGUN MOD · REANIMATOR (NECROMANCER)
   The thrall-raising warden, ported from runegun_7.0 exactly:

     · 85 vitality, a spectral staff, 4 re-rolls
     · slain horrors have a 40% chance to rise as ghost thralls
     · thralls carry a share of your gun and on-hit runes, and fight for you
     · their deaths feed your soul; the pack cap grows every 2 floors
     · the healthiest half follows you through each gate, the rest are tithed
     · every 24s the pack is recalled, or press recall; below 35% vitality a
       surplus of thralls is spent for doubled healing
     · Q (the surge bind) flips the pack between its own hunt (HUNT) and your
       mark (MARK); a mobile PACK button latches the same tap

   The base game in this build has no friendly-enemy support at all, so this
   mod introduces it: it wraps the base sim's targeting, damage, projectile and
   draw seams at load time and adds the reanimation kit on top. The base files
   stay pristine, so a new base build can be dropped in without re-porting the
   character.
   ========================================================= */
(function () {
  "use strict";

  const COLOR = "#8a86a0";
  const GLYPH = "\u16bb";   // RUNEGUN rune for the Reanimator

  window.ModAPI.registerBundled({
    id: "necromancer",
    name: "REANIMATOR",
    author: "runegunmodloader \u00b7 built-in",
    glyph: GLYPH,
    color: COLOR,
    version: 1
  }, function (ModAPI) {
    /* the panel can re-run a mod in the same page (toggle/reinstall); never
       wrap the base globals twice or the wrappers would stack */
    if (window.__necroInstalled) return;
    window.__necroInstalled = true;

    /* ---------- the warden ---------- */
    ModAPI.registerPackage({
      characters: {
        necromancer: {
          name: "REANIMATOR", glyph: GLYPH, color: COLOR, cost: 50000,
          desc: "85 vitality. Slain horrors have a 40% chance to rise as ghost thralls. Thralls carry a share of your gun and your on-hit runes, and fight for you; their deaths feed your soul. The pack's cap grows every 2 floors, and the healthiest half follows you through each gate \u2014 the rest are spent for healing. Every 24s the pack is recalled to your side \u2014 or press recall. Below 35% vitality, a surplus of thralls is tithed for doubled healing.",
          hp: 85, speed: 257.5, dashCd: 1.0, startRunes: 0, rerolls: 4,
          weaponBase: { dmg: 16, rate: 2.6, size: 4 }
        }
      }
    });

    /* =========================================================
       REANIMATOR configuration \u2014 entities/reanimator.js (verbatim)
       ========================================================= */
    const REANIMATOR = {
      /* recall rite */
      recallEvery: 24,
      recallRadius: 74,
      /* soul tithe (emergency sacrifice) */
      sacrificeEvery: 10,
      sacrificeBelow: 0.35,
      sacrificeMinThralls: 5,
      sacrificeMax: 3,
      sacrificeKeep: 3,
      sacrificeHealMul: 2,
      /* pack growth \u2014 the ceiling rises as the descent deepens */
      thrallCapBase: 8,
      thrallCapPerStep: 1,
      thrallCapEveryFloors: 2,
      thrallCapMax: 16,
      /* thrall inheritance */
      thrallDmgShare: 0.5,
      thrallDmgMin: 8,
      thrallShotShare: 0.5,
      /* floor transition */
      floorCarryFrac: 0.5
    };

    const SOUL_FEED = { min: 2, max: 7 };
    function soulFeedHeal() { return Math.floor(rnd(SOUL_FEED.min, SOUL_FEED.max)); }

    function isReanimator(p) {
      return !!p && p.char === "necromancer" && p.hp > 0 && !p.downed;
    }
    /* The host owns the living world in a shared descent; the guest only predicts
       its own body. Timer-driven thrall rites must not run on both sides. */
    function reanimatorAuthority() {
      return !(typeof Net !== "undefined" && Net.active && Net.role === "guest");
    }
    function livingThralls(owner) {
      const out = [];
      if (!owner) return out;
      for (const e of enemies) {
        if (e.team === "p" && e.owner === owner && e.summoned && !e.dead) out.push(e);
      }
      return out;
    }

    /* =========================================================
       THRALL HELPERS \u2014 entities/enemies.js (verbatim)
       ========================================================= */
    function reanimatorThrallCount(owner) {
      if (!owner) return 0;
      let n = 0;
      for (const e of enemies) if (e.team === "p" && e.owner === owner && e.summoned && !e.dead) n++;
      return n;
    }
    function reanimatorThrallCap(owner) {
      if (typeof Game === "undefined") return REANIMATOR.thrallCapBase;
      const lap = typeof loopLen === "function" ? loopLen() : 8;
      const floors = (Game.loop || 0) * lap + (Game.mapIdx || 0);
      return Math.min(REANIMATOR.thrallCapMax,
        REANIMATOR.thrallCapBase + Math.floor(floors / REANIMATOR.thrallCapEveryFloors) * REANIMATOR.thrallCapPerStep);
    }
    /* A thrall's melee blow carries a share of its master's gun, never below
       thrallDmgMin so an unbuilt Reanimator's pack still bites. */
    function thrallHitDamage(owner) {
      const m = owner && owner.mods;
      const base = m ? m.dmg * REANIMATOR.thrallDmgShare : 0;
      return Math.max(REANIMATOR.thrallDmgMin, Math.round(base));
    }
    /* On-hit rune inheritance: a thrall's blow carries the master's status runes.
       Bullet-born thralls pass their shot (`b`) so gunner/spitter keep their
       half-strength inheritance; melee passes nothing and takes full stacks. */
    function thrallRuneOnHit(target, owner, b) {
      if (!target || target.dead || !owner || !owner.mods) return;
      const m = owner.mods;
      const share = REANIMATOR.thrallShotShare;
      const ember = b ? (b.ember != null ? b.ember : m.ember * share) : m.ember;
      const bleed = b ? (b.bleed != null ? b.bleed : (m.bleed || 0) * share) : (m.bleed || 0);
      const frost = b ? (b.frost != null ? b.frost : m.frost * share) : m.frost;
      const storm = b ? (b.storm != null ? b.storm : m.storm * share) : m.storm;
      const venom = b ? (b.venom != null ? b.venom : m.venom * share) : m.venom;
      if (ember) { target.burnT = Math.max(target.burnT || 0, 2 + ember); target.burnDps = Math.max(target.burnDps || 0, 2 + 2 * ember); target.burnBy = owner; }
      if (bleed && typeof bleedTime === "function" && typeof bleedDps === "function") {
        target.bleedT = Math.max(target.bleedT || 0, bleedTime(bleed));
        target.bleedDps = Math.max(target.bleedDps || 0, bleedDps(bleed));
        target.bleedBy = owner;
      }
      if (frost) target.slowT = Math.max(target.slowT || 0, 1 + 0.7 * frost);
      if (venom && puddles.length < 140) dropVenomPool(target.x, target.y, venom, owner);
      if (storm && typeof chainStorm === "function") chainStorm(target, storm, new Set([target]), owner);
    }

    /* the venom pool the bullet path drops \u2014 same numbers, one shared helper */
    function dropVenomPool(x, y, venom, owner) {
      if (!(venom > 0)) return;
      let near = null;
      for (const pu of puddles) {
        if (pu.team === "p" && !pu.lava && !pu.vortex && !pu.phase && !pu.slime &&
            dist2(x, y, pu.x, pu.y) < (pu.r * 0.5) ** 2) { near = pu; break; }
      }
      if (near) {
        near.t = Math.min(near.t, 0.3); near.life = 4;
        near.r = Math.max(near.r, 26 + 14 * venom);
        near.dmg = Math.max(near.dmg, 3 + 2 * venom);
        return;
      }
      if (puddles.length < 140)
        puddles.push({ x, y, r: 26 + 14 * venom, t: 0, life: 4,
          team: "p", dmg: 3 + 2 * venom, color: "#7dff5e", tickMap: {}, owner });
    }

    /* openSpotNear \u2014 entities/deep.js (the base build has no deep floors) */
    function openSpotNear(P, dMin, dMax) {
      for (let t = 0; t < 14; t++) {
        const a = rnd(0, TAU), d = rnd(dMin, dMax);
        const x = clamp(P.x + Math.cos(a) * d, 110, MAP.w - 110), y = clamp(P.y + Math.sin(a) * d, 110, MAP.h - 110);
        if (!MAP.rocks.some(rc => circleRect(x, y, 56, rc))) return { x, y };
      }
      return { x: clamp(P.x + 300, 110, MAP.w - 110), y: P.y };
    }

    /* =========================================================
       THRALL BRAINS \u2014 entities/enemies.js (thrallCursorAI and friends)
       ========================================================= */
    function thrallFollowAI(e) {
      const owner = e.owner;
      if (!owner) { e.vx = e.vy = 0; return; }
      const tx = owner.x + Math.cos(owner.aim) * 240;
      const ty = owner.y + Math.sin(owner.aim) * 240;
      const d = dist2(e.x, e.y, tx, ty);
      const moveAngle = thrallSteerAngle(e, tx, ty);
      if (d > 40 * 40) {
        e.vx = Math.cos(moveAngle) * e.speed * 0.8;
        e.vy = Math.sin(moveAngle) * e.speed * 0.8;
      } else { e.vx *= 0.8; e.vy *= 0.8; }
    }
    const THRALL_CURSOR = {
      arrive: 34,
      reach: 900,
      strafe: 0.35,
      standoff: { gunner: 190, spitter: 250, summoner: 280, riptide: 220 }
    };
    function thrallStandoff(e) {
      const v = THRALL_CURSOR.standoff[e.type];
      return typeof v === "number" ? v : 0;
    }
    function thrallCanSteer(e) {
      switch (e.type) {
        case "dasher": case "slag": case "slagling": return e.phase === "stalk";
        case "slammer": return e.phase === "walk";
        case "angler": return e.phase === "lurk" || e.phase === "reveal";
        case "riptide": return e.phase === "flow";
        case "wisp": case "phylactery": return false;
        default: return true;
      }
    }
    function thrallCursorPoint(owner) {
      if (!owner) return null;
      if (owner.thrallCursor) return owner.thrallCursor;
      return { x: owner.x + Math.cos(owner.aim) * 240, y: owner.y + Math.sin(owner.aim) * 240 };
    }
    function thrallSteerAngle(e, tx, ty) {
      const angle = angTo(e.x, e.y, tx, ty);
      if (!lineBlocked(e.x, e.y, tx, ty)) return angle;
      for (const offset of [0.5, -0.5, 1, -1]) {
        const testAngle = angle + offset;
        if (!lineBlocked(e.x, e.y, e.x + Math.cos(testAngle) * 40, e.y + Math.sin(testAngle) * 40))
          return testAngle;
      }
      return angle;
    }

    /* enemy/boss targeting that also serves the pack (core/world.js, v7) */
    function combatTarget(entityOrX, y) {
      const e = typeof entityOrX === "number"
        ? enemies.find(target => target.team === "p" && target.x === entityOrX && target.y === y)
        : entityOrX;
      if (!e || e.team !== "p") return nearestPlayer(e ? e.x : entityOrX, e ? e.y : y);
      let best = null, bd = Infinity;
      for (const target of enemies) {
        if (target === e || target.dead || target.ghost || target.spawnT > 0 || target.team === "p") continue;
        const d = dist2(e.x, e.y, target.x, target.y);
        if (d < bd) { bd = d; best = target; }
      }
      return best || e.owner || nearestPlayer(e.x, e.y);
    }
    function hasHostileTarget(e) {
      return enemies.some(target => target !== e && !target.dead && !target.ghost && target.spawnT <= 0 && target.team !== "p");
    }

    /* Lift every enemy bullet a thrall just threw (from index `from`) into the
       player-side pool, carrying the master's gun at the v7 bullet-born share. */
    function adoptThrallShots(owner, from) {
      const m = owner && owner.mods;
      for (let i = from; i < ebullets.length; i++) {
        const sb = ebullets[i];
        const nb = {
          x: sb.x, y: sb.y, vx: sb.vx, vy: sb.vy, r: sb.r, dmg: sb.dmg,
          t: 0, life: 2, pierce: 0, bounce: 0, homing: 0,
          venom: 0, ember: 0, frost: 0, storm: 0, execute: 0, knock: 20,
          hitSet: new Set(), thrallShot: true, owner: owner, color: sb.color
        };
        if (m) {
          nb.pierce = Math.max(0, Math.floor((m.pierce || 0) * 0.5));
          nb.bounce = Math.max(0, Math.floor((m.bounce || 0) * 0.5));
          nb.homing = (m.homing || 0) * 0.5;
          nb.venom = (m.venom || 0) * 0.5; nb.ember = (m.ember || 0) * 0.5;
          nb.frost = (m.frost || 0) * 0.5; nb.storm = (m.storm || 0) * 0.5;
          nb.execute = m.execute || 0; nb.knock = m.knock || 30;
        }
        bullets.push(nb);
      }
      if (ebullets.length > from) ebullets.length = from;
    }

    /* =========================================================
       THRALL DISPATCH \u2014 runs the base archetype brain with the pack's
       target in place of a player, then tags anything it threw.
       The base AI reads nearestPlayer / alivePlayers and pushes ebullets and
       shockwaves; swapping those seams lets the same, untouchable archetype
       code fight for the Reanimator (exactly how v7 threads combatTarget in).
       ========================================================= */
    function thrallRunArchetype(e, dt) {
      const orig = ETYPES[e.type] && ETYPES[e.type].__necroOrigAI;
      if (!orig) return;
      const tgt = combatTarget(e);
      const hostileExists = tgt && tgt.team !== "p";
      const eBefore = ebullets.length;
      const sBefore = shockwaves.length;
      const enBefore = enemies.length;
      const prevCtx = window.__thrallContext;
      const prevNP = window.nearestPlayer;
      const prevAP = window.alivePlayers;
      window.__thrallContext = e;
      if (hostileExists) window.nearestPlayer = () => tgt;
      window.alivePlayers = () => (hostileExists ? [tgt] : []);
      try { orig.call(ETYPES[e.type], e, dt); }
      finally {
        window.__thrallContext = prevCtx;
        window.nearestPlayer = prevNP;
        window.alivePlayers = prevAP;
      }
      /* the pack's own bullets join the player-side pool, carrying the master's
         gun at the v7 bullet-born share (gunner/spitter inheritance) */
      adoptThrallShots(e.owner, eBefore);
      /* a friendly wave from a thrall is no longer hostile, and it must carry the
         ledger the friendly-wave loop assumes */
      for (let i = sBefore; i < shockwaves.length; i++) {
        const s = shockwaves[i];
        s.hostile = false; s.owner = s.owner || e.owner;
        if (!s.hitSet) s.hitSet = new Set();
      }
      /* a raised summoner's revenants answer to the same master */
      if (e.type === "summoner" && e.owner) {
        for (let i = enBefore; i < enemies.length; i++) {
          const m2 = enemies[i];
          if (m2 && m2.summoned && m2.team !== "p") {
            m2.team = "p"; m2.owner = e.owner; m2.inherit = true;
            m2.color = "rgba(138,134,160,0.72)";
          }
        }
      }
    }

    function thrallCursorAI(e, dt) {
      const owner = e.owner;
      if (!owner) { e.vx = e.vy = 0; return; }
      const hostile = hasHostileTarget(e);
      const steer = thrallCanSteer(e);
      if (hostile) thrallRunArchetype(e, dt);
      else if (!steer) { thrallFollowAI(e); return; }
      if (!steer) return;
      const c = thrallCursorPoint(owner);
      if (!c) { e.vx = e.vy = 0; return; }
      const dx = c.x - e.x, dy = c.y - e.y;
      const d = Math.hypot(dx, dy);
      if (d > THRALL_CURSOR.reach) { e.vx *= 0.8; e.vy *= 0.8; return; }
      const stand = thrallStandoff(e);
      if (stand > 0) {
        if (d > stand + 24) {
          const a = thrallSteerAngle(e, c.x, c.y);
          e.vx = Math.cos(a) * e.speed * e.slowMul;
          e.vy = Math.sin(a) * e.speed * e.slowMul;
        } else if (d < stand - 24) {
          e.vx = -(dx / d) * e.speed * e.slowMul;
          e.vy = -(dy / d) * e.speed * e.slowMul;
        } else {
          const dir = Math.sin(Game.time * 1.3 + e.r) > 0 ? 1 : -1;
          const sa = Math.atan2(dy, dx) + (Math.PI / 2) * dir;
          e.vx = Math.cos(sa) * e.speed * THRALL_CURSOR.strafe * e.slowMul;
          e.vy = Math.sin(sa) * e.speed * THRALL_CURSOR.strafe * e.slowMul;
        }
      } else if (d > THRALL_CURSOR.arrive) {
        const a = thrallSteerAngle(e, c.x, c.y);
        e.vx = Math.cos(a) * e.speed * e.slowMul;
        e.vy = Math.sin(a) * e.speed * e.slowMul;
      } else { e.vx *= 0.8; e.vy *= 0.8; }
    }

    /* =========================================================
       THE RITES \u2014 entities/reanimator.js (verbatim)
       ========================================================= */
    /* Snapshot the pack for a floor change. The healthiest half of every
       Reanimator's pack is marked to travel; the rest are spent where they stand. */
    function reanimatorFloorCarry() {
      const out = [];
      if (!reanimatorAuthority()) return out;
      for (const p of players) {
        if (!p || p.char !== "necromancer" || p.gone) continue;
        const pack = livingThralls(p);
        if (!pack.length) continue;
        pack.sort((a, b) => (b.hp / b.maxHp || 0) - (a.hp / a.maxHp || 0));
        const keep = Math.max(1, Math.ceil(pack.length * REANIMATOR.floorCarryFrac));
        for (let i = 0; i < pack.length; i++) {
          const e = pack[i];
          if (i < keep) {
            out.push({ owner: p, type: e.type, hpFrac: clamp(e.hp / e.maxHp || 0, 0.05, 1),
              buffed: e.buffed, wrath: e.wrath, rime: e.rime, sear: e.sear });
          } else {
            e.sacrifice = true;
            killEnemy(e, p);
          }
        }
      }
      return out;
    }
    function reanimatorRestoreFloorCarry(carried) {
      if (!carried || !carried.length) return;
      for (const c of carried) {
        const owner = c.owner;
        if (!owner || owner.gone || owner.char !== "necromancer") continue;
        const x = clamp(owner.x + rnd(-46, 46), 60, MAP.w - 60);
        const y = clamp(owner.y + rnd(-46, 46), 60, MAP.h - 60);
        const t = spawnEnemy(c.type, x, y);
        t.team = "p"; t.owner = owner; t.summoned = true; t.inherit = true;
        t.spawnT = 0.35; t.alerted = true;
        t.buffed = !!c.buffed; t.wrath = !!c.wrath; t.rime = !!c.rime; t.sear = !!c.sear;
        t.color = "rgba(138,134,160,0.72)";
        t.hp = t.maxHp = Math.max(1, Math.floor(t.maxHp * 0.5 * c.hpFrac));
        enemies.push(t);
      }
    }
    function reanimatorRecall(p) {
      const thralls = livingThralls(p);
      const n = thralls.length;
      if (!n) return 0;
      const base = p.aim || 0;
      for (let i = 0; i < n; i++) {
        const e = thralls[i];
        const a = base + (i / n) * TAU + rnd(-0.12, 0.12);
        const rr = REANIMATOR.recallRadius + (i % 2 ? 20 : 0);
        let x = clamp(p.x + Math.cos(a) * rr, 40 + e.r, MAP.w - 40 - e.r);
        let y = clamp(p.y + Math.sin(a) * rr, 40 + e.r, MAP.h - 40 - e.r);
        if (MAP.rocks.some(rc => circleRect(x, y, e.r + 2, rc))) {
          const s = openSpotNear(p, REANIMATOR.recallRadius * 0.55, REANIMATOR.recallRadius * 1.5);
          x = s.x; y = s.y;
        }
        for (let k = 0; k < 5; k++) {
          particles.push({ x: e.x + rnd(-8, 8), y: e.y + rnd(-8, 8),
            vx: rnd(-90, 90), vy: rnd(-130, -30), t: 0, life: rnd(0.22, 0.5),
            r: rnd(1.5, 3.5), color: "#8a86a0" });
          particles.push({ x: x + rnd(-8, 8), y: y + rnd(-8, 8),
            vx: rnd(-70, 70), vy: rnd(-110, -20), t: 0, life: rnd(0.2, 0.45),
            r: rnd(1.5, 3), color: "#b9a8ff" });
        }
        e.x = x; e.y = y; e.vx = e.vy = 0;
      }
      shockwaves.push({ x: p.x, y: p.y, r: 8, max: REANIMATOR.recallRadius + 34, speed: 520,
        dmg: 0, hostile: false, color: "#9d6bff", hitSet: new Set() });
      floatText(p.x, p.y - 44, "THRALLS RECALLED", "#b9a8ff", 13);
      if (AudioFX.recall) AudioFX.recall();
      return n;
    }
    function reanimatorRecallNow(p) {
      if (!isReanimator(p)) return false;
      if (!reanimatorRecall(p)) return false;
      p.thrallRecallT = REANIMATOR.recallEvery;
      return true;
    }
    function toggleThrallMode(p) {
      if (!p || p.char !== "necromancer") return;
      p.thrallMode = p.thrallMode === "cursor" ? "ai" : "cursor";
      const cursor = p.thrallMode === "cursor";
      if (typeof toast === "function")
        toast(cursor ? "THRALLS FOLLOW THE MARK \u00b7 Q TO HUNT" : "THRALLS HUNT ON THEIR OWN \u00b7 Q TO MARK");
      if (typeof floatText === "function")
        floatText(p.x, p.y - 46, cursor ? "FOLLOW THE MARK" : "HUNT", "#b9a8ff", 13);
      if (typeof AudioFX !== "undefined" && AudioFX.click) AudioFX.click();
    }
    function reanimatorSacrifice(p) {
      if (!isReanimator(p)) return 0;
      if (p.hp / p.maxHp >= REANIMATOR.sacrificeBelow) return 0;
      const thralls = livingThralls(p);
      if (thralls.length <= REANIMATOR.sacrificeMinThralls) return 0;
      const offer = Math.min(REANIMATOR.sacrificeMax, thralls.length - REANIMATOR.sacrificeKeep);
      if (offer <= 0) return 0;
      thralls.sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
      p.sacrificeTally = 0;
      for (let i = 0; i < offer; i++) {
        const e = thralls[i];
        e.sacrifice = true;
        for (let k = 0; k < 10; k++) {
          const a = rnd(0, TAU), d = rnd(6, 26);
          const sx = e.x + Math.cos(a) * d, sy = e.y + Math.sin(a) * d;
          particles.push({ x: sx, y: sy, vx: (p.x - sx) * rnd(1.2, 2.4), vy: (p.y - sy) * rnd(1.2, 2.4),
            t: 0, life: rnd(0.3, 0.6), r: rnd(1.5, 3.5), color: "#ff6bd6" });
        }
        killEnemy(e, p);
      }
      const total = p.sacrificeTally || 0;
      p.sacrificeTally = 0;
      shockwaves.push({ x: p.x, y: p.y, r: 8, max: 130, speed: 420,
        dmg: 0, hostile: false, color: "#ff6bd6", hitSet: new Set() });
      floatText(p.x, p.y - 46, "+" + total + " SOUL TITHE", "#ff6bd6", 16);
      if (total > 0) toast("THE PACK PAYS \u00b7 +" + total + " VITALITY");
      if (AudioFX.sacrifice) AudioFX.sacrifice();
      return offer;
    }
    function reanimatorTick(p, dt) {
      if (!isReanimator(p)) return;
      if (typeof p.thrallRecallT !== "number") p.thrallRecallT = REANIMATOR.recallEvery;
      if (typeof p.thrallSacrificeT !== "number") p.thrallSacrificeT = REANIMATOR.sacrificeEvery;
      p.thrallRecallT = Math.max(0, p.thrallRecallT - dt);
      p.thrallSacrificeT = Math.max(0, p.thrallSacrificeT - dt);
      if (p.thrallRecallT <= 0) {
        p.thrallRecallT = REANIMATOR.recallEvery;
        reanimatorRecall(p);
      }
      if (p.thrallSacrificeT <= 0) {
        p.thrallSacrificeT = REANIMATOR.sacrificeEvery;
        reanimatorSacrifice(p);
      }
    }

    /* a small HUD line under the vitality bar, written only when it changes */
    let lastThrallCue = null;
    function updateThrallCue(p) {
      const el = document.getElementById("thrallCue");
      if (!el) return;
      if (!p || p.char !== "necromancer") {
        if (lastThrallCue !== "") {
          lastThrallCue = "";
          el.textContent = "";
          el.className = "";
        }
        return;
      }
      const n = reanimatorThrallCount(p);
      const t = Math.ceil(p.thrallRecallT || 0);
      const ready = t <= 0;
      const key = ready && !Input.touchMode && typeof bindLabel === "function" ? bindLabel("recall") : "";
      const modeKey = !Input.touchMode && typeof bindLabel === "function" ? bindLabel("surge") : "";
      const mode = (p.thrallMode === "cursor" ? "MARK" : "HUNT") + (modeKey ? " [" + modeKey + "]" : "");
      const txt = "THRALLS " + n + " / " + reanimatorThrallCap(p) + " \u00b7 " + mode + " \u00b7 " +
        (ready ? "RECALL READY" + (key ? " [" + key + "]" : "") : "RECALL IN " + t + "s");
      const cls = "on" + (ready && n ? " ready" : "");
      if (lastThrallCue !== txt + cls) {
        lastThrallCue = txt + cls;
        el.textContent = txt;
        el.className = cls;
      }
    }

    /* =========================================================
       FLESH WOUNDS \u2014 render/draw.js (the base draws chassis cracks only)
       ========================================================= */
    const WOUNDS_HALF = [
      [[-0.36,-0.56],[-0.20,-0.22],[-0.31,0.12],[-0.14,0.40]],
      [[0.22,-0.42],[0.11,-0.08],[0.29,0.18]],
      [[0.43,0.22],[0.25,0.37]]
    ];
    const WOUNDS_CRIT = WOUNDS_HALF.concat([
      [[-0.08,-0.64],[0.03,-0.32],[-0.04,0.02],[0.11,0.34],[0.02,0.63]],
      [[0.37,-0.52],[0.23,-0.20],[0.33,0.06]],
      [[-0.52,0.32],[-0.31,0.44],[-0.15,0.61]]
    ]);
    function drawWounds(g, hpFrac, s, ichor) {
      if (hpFrac > 0.5) return;
      const crit = hpFrac < 0.3;
      const polys = crit ? WOUNDS_CRIT : WOUNDS_HALF;
      const deep = ichor ? "#1d0b2e" : "#3a0509";
      const blood = ichor ? "#4b2a6e" : "#a3212a";
      const wet = ichor ? "#8a5bd8" : "#e04a52";
      const plot = () => {
        g.beginPath();
        for (const poly of polys) {
          g.moveTo(poly[0][0] * s, poly[0][1] * s);
          for (let i = 1; i < poly.length; i++) g.lineTo(poly[i][0] * s, poly[i][1] * s);
        }
        g.stroke();
      };
      g.save();
      g.shadowBlur = 0; g.lineCap = "round"; g.lineJoin = "round";
      g.globalAlpha = 0.9;
      g.strokeStyle = deep; g.lineWidth = crit ? 2.4 : 1.6; plot();
      g.strokeStyle = blood; g.lineWidth = crit ? 1.2 : 0.8;
      g.translate(0.35, -0.35); plot();
      if (crit) {
        g.globalAlpha = 0.5; g.fillStyle = wet;
        for (const [dx, dy, r] of [[0.30, 0.54, 0.95], [-0.44, 0.20, 0.7], [0.12, -0.68, 0.6]]) {
          g.beginPath(); g.arc(dx * s, dy * s, r * (s / 11), 0, TAU); g.fill();
        }
      }
      g.restore();
    }

    /* =========================================================
       THE REANIMATOR, DRAWN \u2014 render/draw.js (P.char === "necromancer")
       ========================================================= */
    function drawReanimatorWarden(P) {
      const isLocal = P === localPlayer();
      const blink = P.iframes > 0 && Math.floor(Game.time * 14) % 2 === 0;
      if (!blink && P.veilT > 0) {
        cx.globalAlpha = 0.3;
        cx.strokeStyle = "#5ee6ff"; cx.lineWidth = 2;
        cx.setLineDash([3, 7]);
        cx.beginPath(); cx.arc(P.x, P.y, P.r + 3 + Math.sin(Game.time * 22) * 2, 0, TAU); cx.stroke();
        cx.setLineDash([]); cx.globalAlpha = 1;
      }
      if (!blink && P.veilT <= 0) {
        const col = P.dashT > 0 ? "#5ee6ff" : skinColorFor(P);
        const hpFrac = P.maxHp > 0 ? clamp(P.hp / P.maxHp, 0, 1) : 1;
        cx.shadowColor = col; cx.shadowBlur = 14; cx.globalAlpha = 1;
        let tint = gunSkinColorFor(P) || "#8a86a0";
        if (!P.gunSkin) {
          let most = 0;
          for (const id in P.runes) if (P.runes[id] > most) { most = P.runes[id]; tint = RUNES[id].color; }
        }
        const aim = P.aim;
        const kick = P.kickT > 0 ? (P.kickT / 0.09) * 3 : 0;
        const px = P.x - Math.cos(aim) * kick, py = P.y - Math.sin(aim) * kick;
        const perpX = Math.cos(aim + Math.PI / 2), perpY = Math.sin(aim + Math.PI / 2);
        if (P.mods && P.mods.wrath > 0 && hpFrac < 0.3) {
          const rage = Math.min(1, P.mods.wrath * (1 - hpFrac));
          const pulse = 0.75 + 0.25 * Math.sin(Game.time * 9);
          const rr = P.r + 8 + 2 * Math.sin(Game.time * 9);
          cx.save();
          cx.shadowColor = "#ff3d2e"; cx.shadowBlur = 18;
          cx.fillStyle = "#ff3d2e"; cx.globalAlpha = (0.10 + 0.14 * rage) * pulse;
          cx.beginPath(); cx.arc(px, py, rr, 0, TAU); cx.fill();
          cx.strokeStyle = "#ff3d2e"; cx.lineWidth = 2.5; cx.globalAlpha = (0.35 + 0.45 * rage) * pulse;
          cx.beginPath(); cx.arc(px, py, rr, 0, TAU); cx.stroke();
          cx.restore();
        }
        cx.fillStyle = col;
        /* Reanimator: a ragged robe, floating skull, soul core and runic staff. */
        cx.save(); cx.translate(px, py);
        cx.beginPath(); cx.moveTo(0, -10); cx.quadraticCurveTo(12, -8, 10, 8);
        cx.lineTo(-10, 8); cx.quadraticCurveTo(-12, -8, 0, -10); cx.closePath(); cx.fill();
        cx.fillStyle = "#e8e2d0";
        for (const side of [-1, 1]) { cx.beginPath(); cx.arc(side * 9, -5, 4, 0, TAU); cx.fill(); }
        const pulse = 0.6 + 0.4 * Math.sin(Game.time * 5);
        cx.fillStyle = "#9d6bff"; cx.shadowColor = "#9d6bff"; cx.shadowBlur = 10 * pulse;
        cx.beginPath(); cx.arc(0, 0, 4, 0, TAU); cx.fill(); cx.shadowBlur = 0;
        cx.save(); cx.translate(0, -14 + Math.sin(Game.time * 2.5) * 2);
        cx.fillStyle = "#e8e2d0"; cx.beginPath(); cx.arc(0, 0, 5, 0, TAU); cx.fill();
        cx.fillRect(-2.5, 3, 5, 2); cx.fillStyle = "#0b0b14";
        cx.beginPath(); cx.arc(-1.5, 0, 1.2, 0, TAU); cx.fill();
        cx.beginPath(); cx.arc(1.5, 0, 1.2, 0, TAU); cx.fill(); cx.restore();
        cx.rotate(aim); cx.strokeStyle = tint; cx.lineWidth = 2.5;
        cx.beginPath(); cx.moveTo(0, 0); cx.lineTo(24, 0); cx.stroke();
        cx.save(); cx.translate(24, 0); cx.rotate(-aim + Game.time * 2);
        cx.fillStyle = tint; cx.font = "bold 10px monospace"; cx.textAlign = "center"; cx.textBaseline = "middle";
        cx.fillText(GLYPH, 0, 0); cx.restore();
        drawWounds(cx, hpFrac, 11, true); cx.restore();
        cx.shadowBlur = 0;
        cx.lineCap = "butt";

        /* dash cooldown indicator: reload arc, LOCAL warden only */
        if (isLocal && P.dashT <= 0) {
          const rr = P.r + 9;
          const cdFrac = P.dashCdBase > 0 ? clamp(P.dashCd / P.dashCdBase, 0, 1) : 0;
          if (cdFrac > 0) {
            cx.globalAlpha = 0.25; cx.strokeStyle = "#5ee6ff"; cx.lineWidth = 3;
            cx.beginPath(); cx.arc(px, py, rr, 0, TAU); cx.stroke();
            cx.globalAlpha = 0.95; cx.lineWidth = 3; cx.lineCap = "round";
            cx.beginPath(); cx.arc(px, py, rr, -Math.PI / 2, -Math.PI / 2 + (1 - cdFrac) * TAU); cx.stroke();
            cx.lineCap = "butt";
            cx.globalAlpha = 0.6; cx.fillStyle = "#5ee6ff"; cx.font = "bold 8px monospace"; cx.textAlign = "center";
            cx.fillText("RELOAD", px, py + rr + 10);
          }
          cx.globalAlpha = 1;
        }
      }

      if (P.shield > 0) {
        const px = P.x, py = P.y, rr = P.r + 15;
        const pulse = 0.55 + 0.25 * Math.sin(Game.time * 5);
        cx.save();
        cx.shadowColor = "#e0a86b"; cx.shadowBlur = 14;
        cx.globalAlpha = pulse; cx.strokeStyle = "#e0a86b"; cx.lineWidth = 2.5;
        cx.beginPath(); cx.arc(px, py, rr, 0, TAU); cx.stroke();
        cx.globalAlpha = pulse * 0.18; cx.fillStyle = "#e0a86b";
        cx.beginPath(); cx.arc(px, py, rr, 0, TAU); cx.fill();
        cx.shadowBlur = 8; cx.globalAlpha = 1; cx.fillStyle = "#ffe2b0";
        for (let i = 0; i < P.shield; i++) {
          const a = -Math.PI / 2 + i / Math.max(P.shieldMax, 1) * TAU + Game.time * 0.9;
          cx.beginPath(); cx.arc(px + Math.cos(a) * rr, py + Math.sin(a) * rr, 3.2, 0, TAU); cx.fill();
        }
        cx.restore();
      }
      if (P.mods && P.mods.timeField) {
        const R = P.mods.timeR;
        cx.save(); cx.translate(P.x, P.y);
        cx.globalAlpha = 0.08; cx.fillStyle = "#6be0d4";
        cx.beginPath(); cx.arc(0, 0, R, 0, TAU); cx.fill();
        cx.globalAlpha = 0.35 + 0.15 * Math.sin(Game.time * 2);
        cx.strokeStyle = "#6be0d4"; cx.lineWidth = 1.5; cx.setLineDash([3, 9]);
        cx.rotate(Game.time * 0.3);
        cx.beginPath(); cx.arc(0, 0, R, 0, TAU); cx.stroke();
        cx.setLineDash([]); cx.restore(); cx.globalAlpha = 1;
      }
      if (P.mods && P.mods.prickle) {
        const R = P.mods.prickleR, spikes = 22 + Math.round(P.mods.prickle * 6);
        cx.save(); cx.translate(P.x, P.y); cx.rotate(Game.time * 0.6);
        cx.strokeStyle = "#d6e85a"; cx.globalAlpha = 0.5 + 0.2 * Math.sin(Game.time * 5);
        cx.lineWidth = 1.5; cx.shadowColor = "#d6e85a"; cx.shadowBlur = 6;
        cx.beginPath();
        for (let k = 0; k < spikes; k++) {
          const a = k / spikes * TAU;
          cx.moveTo(Math.cos(a) * (R - 7), Math.sin(a) * (R - 7));
          cx.lineTo(Math.cos(a) * (R + 4), Math.sin(a) * (R + 4));
        }
        cx.stroke();
        cx.globalAlpha = 0.16;
        cx.beginPath(); cx.arc(0, 0, R, 0, TAU); cx.stroke();
        cx.restore(); cx.shadowBlur = 0; cx.globalAlpha = 1;
      }
    }

    /* THRALL MARK \u2014 cursor mode shows where the pack is sent; owns the PACK
       button's visibility (only a Reanimator has a pack). */
    function drawThrallCursor(g) {
      const P = typeof localPlayer === "function" ? localPlayer() : null;
      const btn = typeof document !== "undefined" && document.getElementById("btnThrall");
      if (btn) btn.style.display = P && P.char === "necromancer" ? "flex" : "none";
      if (!P || P.char !== "necromancer" || P.thrallMode !== "cursor") return;
      const c = P.thrallCursor;
      if (!c) return;
      const pulse = 0.5 + 0.5 * Math.sin(Game.time * 5);
      g.save();
      g.translate(c.x, c.y);
      g.strokeStyle = "#b9a8ff";
      g.lineWidth = 1.6;
      g.globalAlpha = 0.5 + pulse * 0.35;
      g.beginPath(); g.arc(0, 0, 15 + pulse * 3, 0, TAU); g.stroke();
      g.globalAlpha = 0.32 + pulse * 0.28;
      g.beginPath();
      g.moveTo(-7, 0); g.lineTo(7, 0);
      g.moveTo(0, -7); g.lineTo(0, 7);
      g.stroke();
      g.restore();
    }

    /* =========================================================
       UI \u2014 HUD cue + PACK button + the bind keys (input/controls seams)
       ========================================================= */
    function injectStyles() {
      if (document.getElementById("necro-mod-style")) return;
      const st = document.createElement("style");
      st.id = "necro-mod-style";
      st.textContent =
        "#thrallCue{display:none;margin-top:6px;font-size:calc(10px * var(--text-scale, 1));letter-spacing:.16em;" +
        "color:#b9a8ff;font-variant-numeric:tabular-nums;text-shadow:0 0 8px rgba(157,107,255,.4)}" +
        "#thrallCue.on{display:block}" +
        "#thrallCue.ready{color:#7dff5e;text-shadow:0 0 8px rgba(125,255,94,.45)}";
      (document.head || document.documentElement).appendChild(st);
    }
    function injectDom() {
      /* the cue sits just under the vitality block */
      if (!document.getElementById("thrallCue")) {
        const cue = document.createElement("div");
        cue.id = "thrallCue";
        const hpWrap = document.querySelector("#hud .hp-wrap");
        const strip = document.getElementById("curseStrip");
        if (strip && strip.parentNode) strip.parentNode.insertBefore(cue, strip.nextSibling);
        else if (hpWrap) hpWrap.appendChild(cue);
        else document.body.appendChild(cue);
      }
      /* the mobile PACK button rides with the other touch buttons */
      if (!document.getElementById("btnThrall")) {
        const b = document.createElement("button");
        b.className = "tbtn";
        b.id = "btnThrall";
        b.textContent = "PACK";
        b.style.cssText = "display:none;border-color:#9d6bff;color:#c9b8ff";
        b.addEventListener("click", () => { if (Game.state === "play") Input.surgeTap = true; });
        const bar = document.querySelector(".tbtns");
        if (bar) bar.appendChild(b); else document.body.appendChild(b);
      }
    }
    function extendBinds() {
      Input.recallTap = false; Input.surgeTap = false;
      try {
        if (typeof KEY_ACTIONS !== "undefined" && !KEY_ACTIONS.includes("recall")) KEY_ACTIONS.push("recall", "surge");
        if (typeof KEY_DEFAULTS !== "undefined") {
          if (!KEY_DEFAULTS.recall) KEY_DEFAULTS.recall = ["KeyR", null];
          if (!KEY_DEFAULTS.surge) KEY_DEFAULTS.surge = ["KeyQ", null];
        }
        if (typeof PAD_ACTIONS !== "undefined" && !PAD_ACTIONS.includes("recall")) PAD_ACTIONS.push("recall", "surge");
        if (typeof PAD_DEFAULTS !== "undefined") {
          if (PAD_DEFAULTS.recall === undefined) PAD_DEFAULTS.recall = 3;   // Y
          if (PAD_DEFAULTS.surge === undefined) PAD_DEFAULTS.surge = 2;     // X
        }
      } catch (e) {}
      window.addEventListener("keydown", e => {
        if (Game.state !== "play" || e.repeat) return;
        if (typeof keyBound === "function") {
          if (keyBound("recall", e.code)) Input.recallTap = true;
          if (keyBound("surge", e.code)) Input.surgeTap = true;
        }
      });
    }

    /* AudioFX polyfills for the rites (the base build has no recall/sacrifice) */
    try {
      if (typeof AudioFX !== "undefined") {
        if (!AudioFX.recall) AudioFX.recall = () => { try { AudioFX.pickup && AudioFX.pickup(); } catch (e) {} };
        if (!AudioFX.sacrifice) AudioFX.sacrifice = () => { try { AudioFX.nova && AudioFX.nova(); } catch (e) {} };
      }
    } catch (e) {}

    /* =========================================================
       WRAPPERS \u2014 the base-game seams the kit rides on
       ========================================================= */

    /* --- thrall bookkeeping owned by the mod --- */
    let __hasThralls = false;

    /* --- killEnemy: soul feed on a thrall's death; slain horrors rise --- */
    if (typeof window.killEnemy === "function") {
      const origKill = window.killEnemy;
      window.killEnemy = function (e, killer) {
        if (e && e.team === "p") {
          /* a thrall's death must not touch the bestiary ledger */
          window.__killingThrall = true;
          const eb0 = ebullets.length;
          try { origKill.call(this, e, killer); }
          finally { window.__killingThrall = false; }
          /* a cinder thrall's death ring answers to its master too */
          if (ebullets.length > eb0) adoptThrallShots(e.owner, eb0);
          /* REANIMATOR: its ghost thralls pay their life back as healing.
             A thrall spent by the SOUL TITHE rite pays its multiplier instead. */
          if (e.owner && e.owner.char === "necromancer") {
            const owner = e.owner;
            const heal = soulFeedHeal() * (e.sacrifice ? REANIMATOR.sacrificeHealMul : 1);
            owner.hp = Math.min(owner.maxHp, owner.hp + heal);
            if (owner === localPlayer()) updateHp();
            if (e.sacrifice) owner.sacrificeTally = (owner.sacrificeTally || 0) + heal;
            else floatText(owner.x, owner.y - 30, "+" + heal + " SOUL FEED", "#7dff5e", 11);
          }
          return;
        }
        const r = origKill.apply(this, arguments);
        /* slain horrors sometimes rise as allied ghosts; summons cannot reanimate */
        const reanimator = killer && killer.char === "necromancer";
        if (reanimator && !Game.pvpMode && reanimatorThrallCount(killer) < reanimatorThrallCap(killer) &&
            !e.boss && !e.summoned && e.team !== "p" && Math.random() < 0.4) {
          const thrall = spawnEnemy(e.type, e.x, e.y);
          thrall.team = "p"; thrall.owner = killer; thrall.summoned = true;
          thrall.inherit = true;
          thrall.spawnT = 0.25;
          thrall.hp = thrall.maxHp = Math.max(1, Math.floor(thrall.maxHp * 0.5));
          thrall.color = "rgba(138,134,160,0.72)";
          thrall.alerted = true;
          if (Math.random() < 0.15) {
            thrall.buffed = e.buffed; thrall.wrath = e.wrath; thrall.rime = e.rime; thrall.sear = e.sear;
          }
          enemies.push(thrall);
          floatText(e.x, e.y - 20, "THRALL RISEN", "#8a86a0", 12);
        }
        return r;
      };
    }

    /* --- recordSlain: skipped entirely for a thrall kill --- */
    if (typeof window.recordSlain === "function") {
      const origRecord = window.recordSlain;
      window.recordSlain = function (key, flawless) {
        if (window.__killingThrall) return;
        return origRecord.apply(this, arguments);
      };
    }

    /* --- damageEnemy: the pack refuses its master's friendly fire --- */
    if (typeof window.damageEnemy === "function") {
      const origDmg = window.damageEnemy;
      window.damageEnemy = function (e, dmg, src) {
        if (e && e.team === "p") {
          const ow = src && src.owner;
          /* any warden-owned blow (bullet, wave, pool, thorn, mine) is refused;
             an unowned hostile blow (an enemy's shot) lands */
          if (ow && typeof ow.mods !== "undefined") return;
        }
        return origDmg.apply(this, arguments);
      };
    }

    /* --- contactHurt: a thrall's body bites horrors, not wardens --- */
    if (typeof window.contactHurt === "function") {
      const origContact = window.contactHurt;
      window.contactHurt = function (e, pad, dmg) {
        if (e && e.team === "p") {
          if ((e.friendlyHitAt || 0) > Game.time) return;
          for (const target of enemies) {
            if (target === e || target.dead || target.ghost || target.spawnT > 0 || target.team === "p") continue;
            if (dist2(e.x, e.y, target.x, target.y) < (e.r + target.r + pad) ** 2) {
              e.friendlyHitAt = Game.time + 0.55;
              const bite = e.type === "chaser" ? thrallHitDamage(e.owner) : dmg;
              damageEnemy(target, bite, { owner: e.owner, x: e.x, y: e.y, knock: 18 });
              if (e.type === "chaser" && e.inherit) thrallRuneOnHit(target, e.owner);
              break;
            }
          }
          return;
        }
        return origContact.apply(this, arguments);
      };
    }

    /* --- hurtPlayer: redirected to the pack's target while a thrall's brain runs --- */
    if (typeof window.hurtPlayer === "function") {
      const origHurt = window.hurtPlayer;
      window.hurtPlayer = function (p, dmg, src) {
        if (window.__thrallContext && src && src.team === "p") {
          const t = combatTarget(window.__thrallContext);
          if (t && t.team !== "p") damageEnemy(t, dmg, { owner: src.owner, x: src.x, y: src.y, knock: 18 });
          return;
        }
        return origHurt.apply(this, arguments);
      };
    }

    /* --- ETYPES: route the pack through the thrall brains --- */
    if (typeof ETYPES !== "undefined") {
      for (const type in ETYPES) {
        const T = ETYPES[type];
        if (!T || typeof T.ai !== "function" || T.__necroWrapped) continue;
        T.__necroOrigAI = T.ai;
        T.__necroWrapped = true;
        T.ai = function (e, dt) {
          if (e && e.team === "p") {
            if (e.owner && e.owner.thrallMode === "cursor") return thrallCursorAI(e, dt);
            if (hasHostileTarget(e)) return thrallRunArchetype(e, dt);
            return thrallFollowAI(e);
          }
          return T.__necroOrigAI.call(this, e, dt);
        };
      }
    }

    /* --- hitCandidates: player shots pass clean through the pack --- */
    if (typeof window.hitCandidates === "function") {
      const origCand = window.hitCandidates;
      window.hitCandidates = function (grid, b) {
        const list = origCand.apply(this, arguments);
        if (!list || !__hasThralls) return list;
        const out = [];
        for (const e of list) if (e.team !== "p") out.push(e);
        return out;
      };
    }

    /* --- updatePlayer: the warden's rites, cursor mark and HUD cue --- */
    if (typeof window.updatePlayer === "function") {
      const origUpdate = window.updatePlayer;
      window.updatePlayer = function (p, inp, dt) {
        if (p && p.char === "necromancer" && inp) {
          if (inp.surgeTap) toggleThrallMode(p);
          if (reanimatorAuthority()) {
            if (inp.recallTap) reanimatorRecallNow(p);
            reanimatorTick(p, dt);
          }
          /* the mark the pack follows in cursor mode: the crosshair */
          if (p === localPlayer() && !Input.touchMode && typeof ZOOM !== "undefined") {
            p.thrallCursor = { x: Input.mouseX / ZOOM + Game.cam.x, y: Input.mouseY / ZOOM + Game.cam.y };
          }
          if (p === localPlayer()) updateThrallCue(p);
        }
        return origUpdate.apply(this, arguments);
      };
    }

    /* --- input frames: carry the recall/surge taps the base frame omits --- */
    if (typeof window.localInputFrame === "function") {
      const origLIF = window.localInputFrame;
      window.localInputFrame = function () {
        const f = origLIF.apply(this, arguments);
        f.recallTap = !!Input.recallTap; f.surgeTap = !!Input.surgeTap;
        Input.recallTap = false; Input.surgeTap = false;
        return f;
      };
    }
    if (typeof window.zeroFrame === "function") {
      const origZero = window.zeroFrame;
      window.zeroFrame = function () {
        const f = origZero.apply(this, arguments);
        f.recallTap = false; f.surgeTap = false;
        return f;
      };
    }

    /* --- setupFloor: the healthiest half of the pack walks through the gate --- */
    if (typeof window.setupFloor === "function") {
      const origSetup = window.setupFloor;
      window.setupFloor = function (first) {
        const carried = (!first && reanimatorAuthority()) ? reanimatorFloorCarry() : [];
        const r = origSetup.apply(this, arguments);
        if (carried && carried.length) reanimatorRestoreFloorCarry(carried);
        return r;
      };
    }

    /* --- update: hostile fire bites the pack; track whether the pack is live --- */
    if (typeof window.update === "function") {
      const origTick = window.update;
      window.update = function (dt) {
        try { __hasThralls = enemies.some(e => e.team === "p" && !e.dead); }
        catch (err) { __hasThralls = false; }
        if (__hasThralls && !(typeof Net !== "undefined" && Net.role === "guest")) {
          for (let i = ebullets.length - 1; i >= 0; i--) {
            const b = ebullets[i];
            if (b.team === "p") continue;
            for (const t of enemies) {
              if (t.team !== "p" || t.dead || t.ghost || t.spawnT > 0) continue;
              if (dist2(b.x, b.y, t.x, t.y) < (b.r + t.r) ** 2) {
                damageEnemy(t, b.dmg, { x: b.x, y: b.y });
                ebullets.splice(i, 1);
                break;
              }
            }
          }
        }
        const r = origTick.apply(this, arguments);
        /* the pack is not a horror: the base wave clock counts any living enemy, so
           while thralls stand the next wave would never come. Reproduce the clock
           with the pack excluded (the base block was skipped for exactly this frame). */
        if (__hasThralls && Game.state === "play") {
          const hostiles = enemies.filter(e => e.team !== "p" && !e.dead && !e.ambush && !e.boss).length;
          if (!Game.ambush && !Game.boss && hostiles === 0 && !portal && !Game.inRift &&
              !Game.inSaloon && !Game.inUnknown && !Game.ceremonyT) {
            Game.intermission -= dt;
            if (Game.intermission <= 0) { startWave(); Game.intermission = 3; }
          }
        }
        return r;
      };
    }

    /* --- draw: the mark and the PACK button --- */
    if (typeof window.draw === "function") {
      const origDraw = window.draw;
      window.draw = function () {
        const r = origDraw.apply(this, arguments);
        /* the mark rides the world transform the base only holds mid-frame */
        try {
          cx.save();
          cx.scale(ZOOM, ZOOM);
          cx.translate(-Game.cam.x, -Game.cam.y);
          drawThrallCursor(cx);
          cx.restore();
        } catch (e) {}
        return r;
      };
    }

    /* --- drawWarden: the Reanimator's body --- */
    if (typeof window.drawWarden === "function") {
      const origWarden = window.drawWarden;
      window.drawWarden = function (P) {
        if (!P || P.char !== "necromancer" || P.gone || P.downed)
          return origWarden.apply(this, arguments);
        drawReanimatorWarden(P);
      };
    }

    /* --- drawEnemyBody / drawEnemyBars: the pack is grey, aims at horrors --- */
    if (typeof window.drawEnemyBody === "function") {
      const origBody = window.drawEnemyBody;
      window.drawEnemyBody = function (g, e) {
        if (e && e.team === "p") {
          const t = combatTarget(e);
          /* thralls draw straight on the arena, never through the glow layer */
          cx.save(); cx.translate(e.x, e.y);
          const a = t ? angTo(e.x, e.y, t.x, t.y) : (e.aim || 0);
          drawCreatureBody(cx, e, a);
          cx.restore();
          return;
        }
        return origBody.apply(this, arguments);
      };
    }
    if (typeof window.drawEnemyBars === "function") {
      const origBars = window.drawEnemyBars;
      window.drawEnemyBars = function (e) {
        if (e && e.team === "p") {
          cx.shadowBlur = 0;
          if (e.burnT > 0) { cx.fillStyle = "#ff4d2e"; cx.fillRect(e.x - 4, e.y - e.r - 12, 8, 4); }
          if (e.slowT > 0) { cx.fillStyle = "#5ee6ff"; cx.fillRect(e.x - 4, e.y - e.r - 18, 8, 4); }
          if (e.hp < e.maxHp && !e.boss) {
            cx.fillStyle = "rgba(0,0,0,0.6)"; cx.fillRect(e.x - e.r, e.y + e.r + 4, e.r * 2, 3);
            cx.fillStyle = "#9d6bff";
            cx.fillRect(e.x - e.r, e.y + e.r + 4, e.r * 2 * clamp(e.hp / e.maxHp, 0, 1), 3);
          }
          return;
        }
        return origBars.apply(this, arguments);
      };
    }

    /* --- the cutscene silhouette --- */
    if (typeof window.cutDrawChar === "function") {
      const origCut = window.cutDrawChar;
      window.cutDrawChar = function (x, y, rot, sx, sy, col, alpha, flame, charType) {
        if (charType !== "necromancer") return origCut.apply(this, arguments);
        const gun = (typeof gunSkinColor === "function" && gunSkinColor()) || col;
        const now = (typeof performance !== "undefined" && performance.now ? performance.now() : 0) / 1000;
        cx.save();
        cx.translate(x, y); cx.rotate(rot); cx.scale(sx, sy);
        cx.globalAlpha = alpha;
        if (flame > 0) {
          const f = 14 + Math.random() * 12 * flame;
          cx.fillStyle = "#ffd23d"; cx.shadowColor = "#ff5e2e"; cx.shadowBlur = 14;
          cx.beginPath(); cx.moveTo(-11, -4); cx.lineTo(-11 - f, 0); cx.lineTo(-11, 4); cx.closePath(); cx.fill();
          cx.shadowBlur = 0;
        }
        cx.fillStyle = col;
        cx.beginPath(); cx.moveTo(0, -10); cx.quadraticCurveTo(12, -8, 10, 8);
        cx.lineTo(-10, 8); cx.quadraticCurveTo(-12, -8, 0, -10); cx.closePath(); cx.fill();
        cx.fillStyle = "#e8e2d0";
        for (const side of [-1, 1]) { cx.beginPath(); cx.arc(side * 9, -5, 4, 0, TAU); cx.fill(); }
        const pulse = 0.6 + 0.4 * Math.sin(now * 5);
        cx.fillStyle = "#9d6bff"; cx.shadowColor = "#9d6bff"; cx.shadowBlur = 10 * pulse;
        cx.beginPath(); cx.arc(0, 0, 4, 0, TAU); cx.fill(); cx.shadowBlur = 0;
        cx.save(); cx.translate(0, -14 + Math.sin(now * 2.5) * 2);
        cx.fillStyle = "#e8e2d0"; cx.beginPath(); cx.arc(0, 0, 5, 0, TAU); cx.fill();
        cx.fillRect(-2.5, 3, 5, 2); cx.fillStyle = "#0a0a14";
        cx.beginPath(); cx.arc(-1.5, 0, 1.2, 0, TAU); cx.fill();
        cx.beginPath(); cx.arc(1.5, 0, 1.2, 0, TAU); cx.fill(); cx.restore();
        cx.strokeStyle = gun; cx.lineWidth = 2.5;
        cx.beginPath(); cx.moveTo(0, 0); cx.lineTo(24, 0); cx.stroke();
        cx.save(); cx.translate(24, 0);
        cx.fillStyle = gun; cx.font = "bold 10px monospace"; cx.textAlign = "center"; cx.textBaseline = "middle";
        cx.fillText(GLYPH, 0, 0); cx.restore();
        cx.restore();
        cx.globalAlpha = 1;
      };
    }

    /* --- the saloon: the Reanimator regular --- */
    try {
      if (window.ModAPI) {
        if (!Array.isArray(window.ModAPI.saloonCharacters)) window.ModAPI.saloonCharacters = [];
        if (!window.ModAPI.saloonCharacters.some(r => r && r.char === "necromancer")) {
          window.ModAPI.saloonCharacters.push({
            id: "reanimator", char: "necromancer", skin: "bone", x: 1500, y: 700, aim: Math.PI / 4, lines: [
              "They keep rising. I keep putting them down.",
              "Half vitality, all loyalty. A fair trade.",
              "The dead make better company. They don't talk back.",
              "Four thralls. That's the cap. I've counted."
            ]
          });
        }
      }
    } catch (e) {}

    /* a saved Reanimator is restored after this mod adds the registry entry.
       Base save loading runs before mods, so it discarded a char it did not
       recognise yet \u2014 read the raw save and put the warden back. */
    try {
      if (Meta && Meta.char === "necromancer") Meta.unlocked["char:necromancer"] = true;
      else {
        const raw = localStorage.getItem("runegun.meta.v2");
        if (raw) {
          const d = JSON.parse(raw) || {};
          if (d.char === "necromancer") {
            Meta.char = "necromancer";
            Meta.unlocked["char:necromancer"] = true;
          }
        }
      }
    } catch (e) {}

    injectStyles();
    injectDom();
    extendBinds();

    try { ModAPI.log("REANIMATOR armed \u2014 the pack is in the vault", "log"); } catch (e) {}
  });
})();
