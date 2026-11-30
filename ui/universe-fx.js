"use strict";
// Job Finder: Explore, the Universe. Phase 3B: the cinematic effects of the approved prototype (design/universe-v2-reference.html).
// This file only draws and reports. The camera, clustering and every way of moving stay in ui/universe.js (Phase 3A): this file
// reads the camera each frame and adds, through window.JFUniverseMotion's hooks:
//   - the entrance (first visit: about 3.4 s; returning: under 1 s; reduced motion: one short fade), skipped by any input;
//   - warp-speed light streaks and, for fast travel only, the warp tunnel, both from the camera's own measured speed;
//   - the Warp Drive HUD (camera velocity and acceleration, on-screen motion only);
//   - dynamic acceleration: a short boost on taps and trips, and long trips (the map) that pull back, cross and arrive;
//   - the arrival light, pointer gravity (a glow and ripple; constellations never move), depth of field while travelling;
//   - the minimap with the exploration level; View -> Motion and effects; lighter effects on a slow device.
// Nothing is stored except the motion setting and whether you have seen the entrance, in this screen's own "jf-universe".
(() => {
  const U = window.JFUniverseCore, M = window.JFUniverseMotion, C = window.JFCluster;
  if (!U || !M || !C) return;
  const {MOTION, LAYERS} = M, $ = id => document.getElementById(id);
  const {clamp, smooth, E, now} = U, LN = Math.log, MINT = U.MINT;

  // ================================================================ motion settings: what each one allows (0 turns an effect off)
  const FXP = {
    full:     {warp: 1,   trail: 1,   tunnel: 1,  parts: 1,   grav: 1,  dof: 1,  hud: true,  halo: 1},
    balanced: {warp: .75, trail: .5,  tunnel: .4, parts: .5,  grav: .6, dof: .6, hud: true,  halo: .8},
    minimal:  {warp: .25, trail: .12, tunnel: 0,  parts: 0,   grav: 0,  dof: .3, hud: false, halo: .5},
    reduced:  {warp: 0,   trail: 0,   tunnel: 0,  parts: 0,   grav: 0,  dof: 0,  hud: false, halo: 0}};
  let autoLite = false, autoLiteOn = true;
  function fx() { const f = FXP[U.level()]; return autoLite ? {...f, parts: f.parts * .4, tunnel: f.tunnel * .5, dof: 0, grav: f.grav * .5} : f; }
  let FX = fx();
  MOTION.flights = () => FX.tunnel > 0;              // long trips with the tunnel: Full and Balanced only

  // ================================================================ camera speed, warp and acceleration (measured, never driving)
  let prevK = null, warp = 0, acc = 0, vzS = 0, vpx = 0, vpy = 0, fwdDir = 1, Weff = 0, pulse = null, vpX = 0, vpY = 0, vpT = 0, panX = 0, panY = 0, curl = true,
    fRaw = null, fLast = null, oT = -1e9, vz2 = 0, vr2 = 0, vpx2 = 0, vpy2 = 0, panPX = 0, panPY = 0, wzP = 0;   // refinement: a quicker reading of the camera, for where streaks come from
  const stats = {maxW: 0, hudShown: false, tunnelMax: 0, softMax: 0, arrivals: 0, streaks: 0};
  function boost() { if (!pulse) return 0; const e = (now() - pulse.t0) / pulse.T; if (e >= 1) { pulse = null; return 0; } return pulse.amp * smooth(0, .25, e) * (1 - smooth(.5, .92, e)); }
  MOTION.on.pulse = (amp, T, dir) => { if (U.reduced() || !FX.warp) return; pulse = {t0: now(), T: Math.max(200, T), amp, dir}; U.kick(); };
  function measure(dt, k) {                          // log-zoom per second and screen pixels per second, smoothed
    if (prevK && dt > 0 && dt < 250 && !intro) {
      const a = 1 - Math.exp(-dt / 70), vz = (LN(k.s) - LN(prevK.s)) / dt * 1000;
      vzS += (vz - vzS) * a; vpx += ((k.x - prevK.x) * k.s / dt * 1000 - vpx) * a; vpy += ((k.y - prevK.y) * k.s / dt * 1000 - vpy) * a;
      const a2 = 1 - Math.exp(-dt / 25);             // the same, smoothed over 25 ms instead of 70: the camera can switch from
      vz2 += (vz - vz2) * a2; vr2 += ((k.s / prevK.s - 1) / dt * 1000 - vr2) * a2; vpx2 += ((k.x - prevK.x) * k.s / dt * 1000 - vpx2) * a2; vpy2 += ((k.y - prevK.y) * k.s / dt * 1000 - vpy2) * a2;   // zooming at the pointer to zooming about the middle within two frames (at its limits)
      // this frame's own zoom point: the one point the camera's change left in place (exact; only when it zooms noticeably)
      const r = k.s / prevK.s;
      fRaw = Math.abs(r - 1) > .004 ? [U.W / 2 + (k.x - prevK.x) * k.s / (r - 1), U.H / 2 + (k.y - prevK.y) * k.s / (r - 1)] : null;
      if (fRaw) fLast = fRaw;                       // as the zoom fades out (under 0.4% a frame), the last exact point holds
    } else { vzS = vpx = vpy = vz2 = vr2 = vpx2 = vpy2 = 0; fRaw = null; }
    prevK = {x: k.x, y: k.y, s: k.s};
    // P1.1: zooming toward a point off-centre also moves the camera's centre; that part is the zoom, not a pan. What is left
    // is the real pan, so streaks stream out from the focal point and only real panning runs them sideways.
    panX = vpx - (vpX - U.W / 2) * vzS; panY = vpy - (vpY - U.H / 2) * vzS;
    const b = boost(), raw = intro ? 0 : Math.max(smooth(1, 5, Math.abs(vzS)), smooth(700, 4500, Math.hypot(panX, panY)), b);
    const before = warp; warp += (raw - warp) * (1 - Math.exp(-dt / (raw > warp ? 90 : 420))); if (warp < .002 && !raw) warp = 0;
    acc += ((warp - before) / Math.max(dt, 1) * 1000 - acc) * .25;
    fwdDir = Math.sign(vzS * .45 + b * 2.4 * (pulse ? pulse.dir : 1)) || fwdDir;
    Weff = warp * FX.warp; stats.maxW = Math.max(stats.maxW, Weff);
  }
  function vpStep(dt) {                              // where travel streams out of: the fingers or pointer, or where you're heading
    const d = U.depth; let [tx, ty] = U.visualCentre(), glideTo = false, fU = null;   // glideTo: heading for a constellation (glided to, as in P1.1)
    if (d.steering) { tx = d.mx; ty = d.my;
      if (d.F && d.t > 0) {                          // P1.1: on the way into a constellation, the streaks' origin glides from the
        const [fx, fy] = U.toScreen(d.F.x, d.F.y), b = smooth(0, .75 * U.stage.approach, d.t) * (1 - smooth(U.stage.unfold, 1, d.t));
        tx += (fx - tx) * b; ty += (fy - ty) * b;   // pointer to the constellation, so you travel toward it; back to the pointer as it settles
        glideTo = b > 0;
      } }
    else if (d.F && (d.flight || d.glide || Weff > .05)) { [tx, ty] = U.toScreen(d.F.x, d.F.y); glideTo = true; }
    curl = !glideTo;                                 // heading for a constellation: the straight P1.1 streaks, unchanged
    // P1.1 streak refinement: the point you zoom toward is where space really streams out of, right up to the screen's edges and
    // corners (it used to be held within 15-85% of the screen); heading for a constellation keeps the P1.1 glide and its limits
    if (glideTo) { tx = clamp(tx, U.W * .15, U.W * .85); ty = clamp(ty, U.H * .15, U.H * .85); }
    else {                                           // the point space really streams out of: the one point the camera's
      // zoom leaves in place (the pointer, unless the camera is held at a limit of the universe and zooms about the middle).
      // Measured exactly from each frame's change of the camera; as the zoom fades out it holds until a new zoom gives a new
      // one; only before any zoom is the pointer (or the middle) used
      const ex = fRaw || fLast;
      fU = ex ? [clamp(ex[0], -U.W, 2 * U.W), clamp(ex[1], -U.H, 2 * U.H)] : null;
      if (fU) [tx, ty] = fU;
      tx = clamp(tx, -U.W * .5, U.W * 1.5); ty = clamp(ty, -U.H * .5, U.H * 1.5);   // beyond that, the rest is a sideways drift
      wzP = smooth(.15, .5, Math.abs(vz2));          // how much of the camera's movement is zoom (vs. a sideways pan)
    }
    panPX = panX; panPY = panY;
    if ((!vpX && !vpY) || Weff < .03) { vpX = tx; vpY = ty; vpT = now(); if (!fRaw) fLast = null; return; }   // P1.1: while no streaks show, the origin is simply there
    if (!glideTo) {                                  // the zoom point (the pointer): the origin is there at once, and every streak
      const jx = tx - vpX, jy = ty - vpY; vpX = tx; vpY = ty; vpT = now(); rebase(jx, jy); if (Math.hypot(jx, jy) > 2) oT = now();   // stays where it is on screen, so nothing jumps; they turn
      panX = vpx - (vpX - U.W / 2) * vzS; panY = vpy - (vpY - U.H / 2) * vzS;   // toward the new direction along their curved trails
      // what is left to move the streaks sideways: while zooming, read as quickly as the origin (so the two always agree);
      // while only panning, as before (the quick reading would make drag streaks flicker in length)
      const rx = fU ? (fU[0] - vpX) * vr2 : vpx2 - (vpX - U.W / 2) * vr2, ry = fU ? (fU[1] - vpY) * vr2 : vpy2 - (vpY - U.H / 2) * vr2;   // zero unless the zoom point is far off screen
      panPX = panX + (rx - panX) * wzP; panPY = panY + (ry - panY) * wzP;
      return;
    }
    // heading for a constellation (P1.1, unchanged): the origin follows it (it moves smoothly as the camera centres it) but never by
    // more than 16 px a frame, so a change of target is a glide, never a jump
    let mx = tx - vpX, my = ty - vpY;
    const cap = 16 * Math.min(4, Math.max(1, dt / (1000 / 60))), m = Math.hypot(mx, my); if (m > cap) { mx *= cap / m; my *= cap / m; }
    vpX += mx; vpY += my; vpT = now();
  }
  MOTION.labelA = () => 1 - smooth(.15, .45, Weff);  // labels step aside while travelling fast and come back on arrival
  MOTION.nebBoost = () => .12 * Weff;

  // ================================================================ light streaks and the warp tunnel
  const PN = 260, parts = [], segs = [], trk = []; let segN = 0, trkN = 0;   // trk: the first 60 streaks by identity (checks)
  // the spread of new streaks around the origin (+-62% of the screen), moved over just enough to cover the whole screen when the
  // origin is near an edge or corner (unchanged anywhere near the middle, and on the way into a constellation)
  const cover = (o, S) => { if (!curl) return 0; const lo = o - .62 * S, hi = o + .62 * S; return lo > -60 ? -60 - lo : hi < S + 60 ? S + 60 - hi : 0; };
  function spawnP(p, near) { const K = Math.max(U.W, U.H) * .18; p.z = near ? .12 + Math.random() * .15 : .85 + Math.random() * .35;
    p.x = ((Math.random() * 2 - 1) * U.W * .62 + cover(vpX, U.W)) * p.z / K; p.y = ((Math.random() * 2 - 1) * U.H * .62 + cover(vpY, U.H)) * p.z / K;
    p.fresh = true; return p; }
  function rebase(dx, dy) {                          // the origin has moved by (dx, dy): every visible streak keeps its place on
    if (!dx && !dy) return; const K = Math.max(U.W, U.H) * .18, far = Math.hypot(dx, dy) > 40;   // screen; after a long move
    for (const p of parts) {                         // the faint ones (shorter than 6 px) start again around the new point
      if (far && !(p.len > 6)) { spawnP(p, vzS < 0); continue; }
      p.x -= dx * p.z / K; p.y -= dy * p.z / K; p.px -= dx; p.py -= dy; }
  }
  // curved trails: each streak remembers the direction it has been moving in lately (TRAIL_MS); its tail half follows that
  // direction and its head half the current one. Moving steadily, the two are the same and the streak is the straight line it
  // always was; turning, it bends smoothly into the new direction (by at most TRAIL_BEND), never randomly.
  const TRAIL_MS = 80, TRAIL_BEND = Math.PI / 6, TURN = Math.PI / 3;
  function drawWarp(g, dt) {                         // depth-projected stars that stretch along the direction of travel
    const w = Weff, n = Math.round(PN * FX.parts), W = U.W, H = U.H;
    if (!parts.length) for (let i = 0; i < PN; i++) { const p = spawnP({}, false); p.z = .1 + Math.random() * 1.1; parts.push(p); }
    if (w < .03 || !n) { for (const p of parts) p.fresh = true; segN = trkN = 0; return; }
    stats.streaks++; segN = 0; trkN = 0;
    const K = Math.max(W, H) * .18, dz = (vzS * .45 + boost() * 2.4 * (pulse ? pulse.dir : 1)) * dt / 1000;
    const L = 1 + 14 * w * FX.trail, al = smooth(.03, .5, w), P = [new Path2D(), new Path2D(), new Path2D()];
    const ha = 1 - Math.exp(-dt / TRAIL_MS);
    for (let i = 0; i < n; i++) { const p = parts[i];
      p.z -= dz; p.x -= panPX * dt / 1000 * p.z / K * .7; p.y -= panPY * dt / 1000 * p.z / K * .7;
      if (p.z < .05) spawnP(p, false); else if (p.z > 1.3) spawnP(p, true);
      const rx = p.x / p.z * K, ry = p.y / p.z * K, sx = vpX + rx, sy = vpY + ry;
      if (sx < -60 || sx > W + 60 || sy < -60 || sy > H + 60) { spawnP(p, dz < 0); continue; }
      if (p.fresh) { p.px = rx; p.py = ry; p.hx = p.hy = 0; p.len = 0; p.pa = undefined; p.fresh = false; continue; }
      const dx = rx - p.px, dy = ry - p.py, dl = Math.hypot(dx, dy);
      if (!p.hx && !p.hy) { p.hx = dx; p.hy = dy; } else { p.hx += (dx - p.hx) * ha; p.hy += (dy - p.hy) * ha; }
      let ex = dx * L, ey = dy * L; const len = Math.hypot(ex, ey); if (len > 280) { ex *= 280 / len; ey *= 280 / len; }
      // a long streak turns toward a new direction by at most TURN a frame (when the zoom point leaps across the screen, space
      // there reverses at once; the streak swings round instead of flipping). Short ones, and steady motion, are drawn as they are.
      const ang = Math.atan2(dy, dx), hl = Math.hypot(p.hx, p.hy);
      // reversing through a standstill (end of a scroll, a drag back): the streak shrinks and turns round as before; only a
      // change of direction at speed (the zoom point leaping across the screen) swings and bends
      const rev = now() - oT > 100 && dx * p.hx + dy * p.hy < 0 && dl < .5 * hl;   // (the zoom point has not just moved)
      if (!curl || p.pa === undefined || len < 6 || rev) p.pa = ang;
      else { const dA = Math.atan2(Math.sin(ang - p.pa), Math.cos(ang - p.pa)), mt = TURN * Math.min(4, dt / (1000 / 60));
        if (Math.abs(dA) > mt) { p.pa += Math.sign(dA) * mt; const el = Math.min(len, 280); ex = Math.cos(p.pa) * el; ey = Math.sin(p.pa) * el; }
        else p.pa = ang; }
      p.len = len;
      if (i < 60) trk[trkN++] = [i, sx, sy, len, p.z, dx, dy];   // checks: by identity, with this frame's movement
      // specks under 8 px stay straight, as before
      const bend = curl && !rev && len >= 8 && hl > 1e-6 && dl > 1e-6 ? clamp(Math.atan2(ex * p.hy - ey * p.hx, ex * p.hx + ey * p.hy), -TRAIL_BEND, TRAIL_BEND) * smooth(.15, .5, hl / dl) : 0;
      const b = p.z < .35 ? 2 : p.z < .7 ? 1 : 0; p.px = rx; p.py = ry;
      if (Math.abs(bend) < .01) {                    // moving steadily: the straight streak, exactly as before
        P[b].moveTo(sx - ex, sy - ey); P[b].lineTo(sx + .01, sy);
        if (segN < 80 && len > 2) { segs[segN++] = [sx - ex, sy - ey, sx, sy, sx - ex / 2, sy - ey / 2, i]; }   // checks: a sample of the streaks
        continue;
      }
      const c = Math.cos(bend), sn = Math.sin(bend), hx = ex / 2, hy = ey / 2, cx = sx - hx, cy = sy - hy;
      const tx = cx - (hx * c - hy * sn), ty = cy - (hx * sn + hy * c);
      P[b].moveTo(tx, ty); P[b].quadraticCurveTo(cx, cy, sx + .01, sy);
      if (segN < 80 && len > 2) { segs[segN++] = [tx, ty, sx, sy, cx, cy, i]; }   // [tail, head, control, which streak]
    }
    g.lineCap = "round";
    [[.28, 1], [.5, 1.4], [.82, 2]].forEach(([o, lw], i) => { g.strokeStyle = `rgba(214,222,255,${o * al})`; g.lineWidth = lw; g.stroke(P[i]); });
    g.lineCap = "butt";
  }
  function drawTunnel(g, t, top) {                   // fast travel only: light at the vanishing point, travelling rings, darker edges
    const T = smooth(.5, .92, Weff) * FX.tunnel; if (!top) stats.tunnelMax = Math.max(stats.tunnelMax, T); if (T < .01) return;
    const W = U.W, H = U.H, R0 = Math.hypot(W, H) * .62;
    if (top) { const rg = g.createRadialGradient(vpX, vpY, R0 * .2, vpX, vpY, R0); rg.addColorStop(0, "rgba(4,5,14,0)"); rg.addColorStop(1, `rgba(4,5,14,${.6 * T})`);
      g.fillStyle = rg; g.fillRect(0, 0, W, H); return; }
    U.glow(g, vpX, vpY, R0 * .55, "#3c4fb4", .32 * T); U.glow(g, vpX, vpY, R0 * .16, "#7d8cff", .14 * T); U.glow(g, vpX, vpY, R0 * .06, MINT, .12 * T);
    for (let i = 0; i < 6; i++) { let f = (t / 1100 * fwdDir + i / 6) % 1; if (f < 0) f += 1; const r = R0 * (.05 + .95 * f * f);
      g.strokeStyle = `rgba(125,140,255,${.13 * T * Math.sin(Math.PI * f)})`; g.lineWidth = 1 + 3 * f; g.beginPath(); g.ellipse(vpX, vpY, r * 1.12, r * .86, 0, 0, 6.2832); g.stroke(); }
  }

  // ================================================================ arrival light
  let arrival = null;
  MOTION.on.arrive = c => { if (!FX.halo || intro) return; arrival = {c, t0: now()}; stats.arrivals++; U.kick(); };
  function drawArrival(g, S) {
    if (!arrival || !FX.halo) { arrival = null; return; }
    const e = (now() - arrival.t0) / 1200, c = arrival.c; if (e >= 1 || U.depth.F !== c) { arrival = null; return; }
    const a = FX.halo * (1 - e) * smooth(0, .12, e);
    U.glow(g, c.x, c.y, (70 + 160 * E.out(e)) * S, MINT, .4 * a);
    g.strokeStyle = `rgba(103,216,198,${.4 * a})`; g.lineWidth = 2 * S; g.beginPath(); g.arc(c.x, c.y, U.RL * (.12 + .55 * E.out(e)), 0, 6.2832); g.stroke();
  }

  // ================================================================ Warp Drive HUD
  let hudOn = false, hudOff = 0;
  function hud() {
    const w = Weff, want = FX.hud && !intro && (w > .5 || (hudOn && (w > .18 || now() < hudOff)));
    if (w > .18) hudOff = now() + 350;
    if (want !== hudOn) { hudOn = want; $("hud").classList.toggle("on", want); if (want) stats.hudShown = true; }
    if (!hudOn) return;
    $("hudV").style.width = (clamp(w) * 100).toFixed(1) + "%";
    const a = clamp(acc / 2.5, -1, 1), ai = $("hudA"); ai.style.left = (a >= 0 ? 50 : 50 + a * 50) + "%"; ai.style.width = Math.abs(a) * 50 + "%";
    $("hudS").textContent = acc > .45 ? "Accelerating" : acc < -.45 ? "Decelerating" : "Cruising";
    const dest = U.depth.F;
    $("hudD").textContent = (fwdDir > 0 ? "Inbound" : "Outbound") + (dest && fwdDir > 0 ? " · " + U.short(dest.name, 26) : "");
  }

  // ================================================================ pointer gravity and depth of field
  const ptr = {x: 0, y: 0, t: 0, in: false};
  const stage = $("stage");
  stage.addEventListener("pointermove", e => { if (e.pointerType !== "mouse") return; ptr.x = e.clientX; ptr.y = e.clientY; ptr.t = now(); ptr.in = true; if (FX.grav > 0) U.kick(); });
  stage.addEventListener("pointerleave", () => { ptr.in = false; U.kick(); });
  let gravLive = false, gravFrame = false;
  function gravAt(x, y, r) {                         // the pointer's pull on a constellation: 0 far away, 1 on top of it
    if (!ptr.in || FX.grav <= 0 || U.mode !== "universe" || intro || U.depth.touches > 0 || U.depth.F) return 0;
    return FX.grav * (1 - smooth(r * .5, r + 110, Math.hypot(ptr.x - x, ptr.y - y))) * (1 - smooth(4000, 6000, now() - ptr.t));   // settles if the pointer rests
  }
  const colOf = c => c.emp ? C.empColour(c.emp) : "#dfe4ee";
  MOTION.clusterFx = (c, x, y, k) => {
    const [sx, sy] = U.toScreen(x, y, k), dof = Weff * FX.dof;
    const soft = dof > .01 && c !== U.depth.F ? dof * smooth(90, 460, Math.hypot(sx - vpX, sy - vpY)) : 0, gp = gravAt(sx, sy, c.sz * k.s);
    if (soft > stats.softMax) stats.softMax = soft;
    if (gp > .05) gravFrame = true;
    if (soft < .01 && gp < .05) return null;
    return {keep: 1 - .45 * soft, before(g, a, S) {           // a softer, wider glow when out of focus; a brighter one and ripples near the pointer
      const r = c.sz, col = colOf(c);
      U.glow(g, x, y, r * 2.8 * (1 + .8 * soft + .14 * gp), col, .32 * a * (.5 * soft + 1.1 * gp));
      if (gp > .2 && !U.reduced()) { const t = now();
        for (let i = 0; i < 2; i++) { const f = (t / 1500 + i / 2) % 1; g.strokeStyle = `rgba(255,255,255,${.22 * gp * (1 - f) * a})`; g.lineWidth = S; g.beginPath(); g.arc(x, y, r + (12 + 46 * f) * S, 0, 6.2832); g.stroke(); } }
    }};
  };

  // ================================================================ entrance
  let intro = null;
  function startIntro(kind) {
    const fin = U.uniCam;
    if (U.reduced()) kind = "fade";
    const T = kind === "first" ? 3400 : kind === "return" ? 900 : 300;
    intro = {kind, t0: now(), T, fin}; prevK = null; warp = Weff = 0; pulse = null; arrival = null;
    if (kind === "fade") { const cv = $("cv"); cv.classList.add("fade"); setTimeout(() => cv.classList.remove("fade"), 60); }
    document.body.classList.add("intro"); $("skip").hidden = kind === "fade";
    U.setCam(fin.x, fin.y, fin.s, 0);
    U.remember({visited: 1});
    U.announce(kind === "first" ? "Entering your universe" : ""); U.kick();
  }
  function introState() {
    const t = now() - intro.t0, T = intro.T, fin = intro.fin = U.uniCam, e = clamp(t / T);   // live: a resize during it still ends right
    let st;
    if (intro.kind === "first") {
      const q = E.inOut(e);
      U.setCam(fin.x * q, fin.y * q, fin.s * (1.15 - .15 * q), (4 * Math.PI / 180) * (1 - q));
      st = {bg: smooth(0, 700, t), core: smooth(0, 700, t), coreR: back(clamp(t / 700)), bloom: 1.4 * smooth(300, 900, t) * (1 - smooth(1000, 2400, t)),
        neb: .35 + .9 * smooth(200, 900, t) * (1 - smooth(1100, 2600, t) * .75), sweep: t > 1000 && t < 2200 ? (t - 1000) / 1200 : 0,
        lines: smooth(1600, 2300, t) * (1 - smooth(2600, 3200, t)), cl: smooth(2350, 3100, t), ui: smooth(2500, 3300, t), t, first: true};
    } else if (intro.kind === "return") {
      const q = E.out(e); U.setCam(fin.x, fin.y, fin.s * (1.05 - .05 * q), 0);
      st = {bg: 1, core: smooth(0, 300, t), coreR: 1, bloom: 0, neb: .45, sweep: 0, lines: 0, cl: smooth(150, 700, t), ui: smooth(300, 900, t), t, first: false};
    } else { U.setCam(fin.x, fin.y, fin.s, 0); st = {bg: 1, core: 1, coreR: 1, bloom: 0, neb: .45, sweep: 0, lines: 0, cl: 1, ui: 1, t, first: false}; }
    if (t > (intro.kind === "first" ? 2400 : 0)) document.body.classList.remove("intro");
    if (t >= T) { endIntro(); return null; }
    return st;
  }
  const back = t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  function endIntro() {
    if (!intro) return;
    const fin = U.uniCam; intro = null; U.setCam(fin.x, fin.y, fin.s, 0);
    document.body.classList.remove("intro"); $("skip").hidden = true; U.updateChrome(); U.afterMove(); U.kick();
  }
  MOTION.ent = () => intro ? introState() : null;
  MOTION.on.skip = () => { if (!intro) return false; endIntro(); return true; };
  MOTION.on.intro = () => !!intro;
  MOTION.on.enter = () => startIntro(U.prefs.visited ? "return" : "first");
  $("skip").addEventListener("click", endIntro);
  function drawSweep(g, st) {                        // a slow sweep of light across the sky during the first entrance
    if (!st || !(st.sweep > 0)) return;
    const W = U.W, H = U.H, sx = -W * .3 + st.sweep * W * 1.6, lg = g.createLinearGradient(sx - 160, 0, sx + 160, 0);
    lg.addColorStop(0, "rgba(160,190,255,0)"); lg.addColorStop(.5, "rgba(160,190,255,.07)"); lg.addColorStop(1, "rgba(160,190,255,0)"); g.fillStyle = lg; g.fillRect(0, 0, W, H);
  }
  const h3 = new Map();
  function hashes(j) { let h = h3.get(j.key); if (!h) { h = [C.hash("e1" + j.key), C.hash("e2" + j.key), C.hash("e3" + j.key), C.hash("e4" + j.key) < .5 ? -1 : 1]; h3.set(j.key, h); } return h; }
  function drawIntroStars(g, st, S) {                // first visit: every job arrives from far out and settles into its constellation
    if (!st || !st.first) return;
    const t = st.t, R = U.R, st2 = U.stretch(), fade = 1 - smooth(2600, 3200, t); if (fade <= 0) return;
    for (const c of U.clusters) { const col = colOf(c), ang = Math.atan2(c.y, c.x);
      for (const j of c.members) {
        const [ha, hb, hc, side] = hashes(j), appear = 500 + ha * 700, a0 = smooth(appear, appear + 400, t); if (a0 <= 0) continue;
        const far = R * (1.45 + 1.1 * hc), an = hb * 6.2832, depth = ha < .5 ? .7 : 1, p0 = c.pos.get(j.key);
        const sx = Math.cos(an) * far * st2 * depth, sy = Math.sin(an) * far * depth, drift = smooth(appear, 1700, t) * .08;
        const fs = 1300 + (ang + Math.PI) / 6.2832 * 600 + hc * 400, p = E.inOut(clamp((t - fs) / 900));
        const bx = sx * (1 - drift), by = sy * (1 - drift), ex = c.x + p0.ix, ey = c.y + p0.iy;
        const mx = (bx + ex) / 2 - (ey - by) * .25 * side, my = (by + ey) / 2 + (ex - bx) * .25 * side, q = 1 - p;
        const x = q * q * bx + 2 * q * p * mx + p * p * ex, y = q * q * by + 2 * q * p * my + p * p * ey, m = j._m || 0, a = a0 * fade * (.5 + .5 * m);
        if (p > 0 && p < 1) { const p2 = Math.max(0, p - .1), q2 = 1 - p2, tx = q2 * q2 * bx + 2 * q2 * p2 * mx + p2 * p2 * ex, ty = q2 * q2 * by + 2 * q2 * p2 * my + p2 * p2 * ey;
          g.strokeStyle = col; g.globalAlpha = .35 * a; g.lineWidth = 2 * S; g.beginPath(); g.moveTo(tx, ty); g.lineTo(x, y); g.stroke(); g.globalAlpha = 1; }
        U.glow(g, x, y, (8 + 10 * m) * S, col, .45 * a);
        g.globalAlpha = a; g.fillStyle = col; g.beginPath(); g.arc(x, y, (1.6 + 2.4 * m) * S, 0, 6.2832); g.fill(); g.globalAlpha = 1;
      }
    }
  }

  // ================================================================ minimap and exploration level
  const mini = $("miniCv"), mg = mini.getContext("2d"); let miniOpen = true;
  function miniSize() { const w = U.narrow ? 150 : 168, h = U.narrow ? 100 : 108, d = U.DPR; mini.width = Math.round(w * d); mini.height = Math.round(h * d); mini.dataset.w = w; mini.dataset.h = h; }
  function setMini(on, save) { miniOpen = on; $("mini").classList.toggle("collapsed", !on); document.body.classList.toggle("mapopen", on);
    const t = $("miniTog"); t.setAttribute("aria-expanded", String(on)); t.textContent = on ? "Hide" : "Map"; t.setAttribute("aria-label", on ? "Hide the map" : "Show the map");
    if (save) U.remember({map: on}); U.kick(); }
  $("miniTog").addEventListener("click", () => setMini(!miniOpen, true));
  function miniXf() { const w = +mini.dataset.w || 168, h = +mini.dataset.h || 108, b = U.wb, s = Math.min((w - 10) / (b.x1 - b.x0), (h - 10) / (b.y1 - b.y0));
    return {w, h, s, ox: w / 2 - (b.x0 + b.x1) / 2 * s, oy: h / 2 - (b.y0 + b.y1) / 2 * s}; }
  const dotR = c => 1.6 + Math.sqrt(c.n) * .42;
  let lvlShown = "";
  function drawMini(k) {
    const lv = U.mode === "star" ? 2 : U.mode === "constellation" ? 1 : 0, name = ["Universe", "Constellation", "Star"][lv];
    if (name !== lvlShown) { lvlShown = name; $("lvlName").textContent = name; [...$("lvl").querySelectorAll("i")].forEach((e, i) => e.classList.toggle("on", i <= lv));
      $("lvl").setAttribute("aria-label", `Exploration level: ${name}`); }
    if (!miniOpen) return;
    const m = miniXf(), cur = U.cur, W = U.W, H = U.H, R = U.R, d = U.DPR; if (mini.width !== Math.round(m.w * d)) miniSize();
    mg.setTransform(d, 0, 0, d, 0, 0); mg.clearRect(0, 0, m.w, m.h);
    mg.fillStyle = "rgba(5,6,15,.6)"; mg.fillRect(0, 0, m.w, m.h);
    mg.strokeStyle = "rgba(255,255,255,.08)"; mg.lineWidth = 1;
    for (const f of [.4, .7, 1]) { mg.beginPath(); mg.ellipse(m.ox, m.oy, R * f * U.stretch() * m.s, R * f * m.s, 0, 0, 6.2832); mg.stroke(); }
    for (const c of U.clusters) { const x = c.x * m.s + m.ox, y = c.y * m.s + m.oy, r = dotR(c);
      mg.globalAlpha = c === cur ? 1 : cur ? .45 : .85; mg.fillStyle = colOf(c); mg.beginPath(); mg.arc(x, y, r, 0, 6.2832); mg.fill();
      if (c === cur) { mg.globalAlpha = 1; mg.strokeStyle = MINT; mg.lineWidth = 1.5; mg.beginPath(); mg.arc(x, y, r + 3, 0, 6.2832); mg.stroke(); } }
    mg.globalAlpha = 1; mg.fillStyle = MINT; mg.beginPath(); mg.arc(m.ox, m.oy, 2.4, 0, 6.2832); mg.fill();
    const x0 = clamp((k.x - W / 2 / k.s) * m.s + m.ox, 1, m.w - 1), x1 = clamp((k.x + W / 2 / k.s) * m.s + m.ox, 1, m.w - 1);
    const y0 = clamp((k.y - H / 2 / k.s) * m.s + m.oy, 1, m.h - 1), y1 = clamp((k.y + H / 2 / k.s) * m.s + m.oy, 1, m.h - 1);
    if (x1 - x0 > 2 && y1 - y0 > 2) { mg.fillStyle = "rgba(103,216,198,.07)"; mg.fillRect(x0, y0, x1 - x0, y1 - y0); mg.strokeStyle = "rgba(255,255,255,.7)"; mg.strokeRect(x0 + .5, y0 + .5, x1 - x0 - 1, y1 - y0 - 1); }
  }
  function miniHit(x, y) { const m = miniXf(); let best = null, bd = Infinity;
    for (const c of U.clusters) { const d = Math.hypot(c.x * m.s + m.ox - x, c.y * m.s + m.oy - y); if (d < dotR(c) + 9 && d < bd) { bd = d; best = c; } } return {best, m}; }
  mini.addEventListener("click", e => {             // a constellation: travel there; anywhere else: glide over to that spot
    endIntro();
    const r = mini.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, {best, m} = miniHit(x, y);
    if (best) { if (best === U.cur) { if (U.mode === "star") U.unfocusStar(); return; } U.flyTo(best); return; }
    U.lookAt((x - m.ox) / m.s, (y - m.oy) / m.s);
  });

  // ================================================================ View -> Motion and effects
  const NOTE = {full: "Full cinematic: warp tunnel, light trails, depth of field and pointer gravity.",
    balanced: "Balanced: shorter trails, fewer streaks and a softer tunnel.",
    minimal: "Minimal: the camera glides only as needed. No tunnel, streaks or HUD.",
    reduced: "Reduced motion: no simulated speed or large camera moves. Changes fade or happen at once."};
  function motionUi() {
    for (const b of $("motion").children) b.setAttribute("aria-pressed", String(b.dataset.m === MOTION.pref));
    const l = U.level(); $("motionNote").textContent = (MOTION.pref === "auto" ? "Following your device. " : "") + NOTE[l] + (autoLite && l !== "reduced" ? " Effects are lightened for this device." : "");
    document.body.classList.toggle("cine", l !== "reduced");
  }
  $("motion").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return;
    MOTION.pref = b.dataset.m; U.remember({motion: MOTION.pref}); FX = fx();
    if (U.reduced()) { pulse = null; warp = Weff = 0; U.interrupt(); } motionUi(); U.kick(); });
  $("autoTog").addEventListener("change", e => { autoLiteOn = e.target.checked; if (!autoLiteOn && autoLite) { autoLite = false; MOTION.dprCap = 2; U.sharpness(); } FX = fx(); motionUi(); U.remember({lite: autoLiteOn}); });
  $("replayFirst").addEventListener("click", () => { $("sheet").hidden = true; $("viewBtn").setAttribute("aria-expanded", "false"); startIntro("first"); });
  $("replayReturn").addEventListener("click", () => { $("sheet").hidden = true; $("viewBtn").setAttribute("aria-expanded", "false"); startIntro("return"); });
  $("warpDemo").addEventListener("click", () => { $("sheet").hidden = true; $("viewBtn").setAttribute("aria-expanded", "false");
    const k = U.cam(), cur = U.cur, far = U.clusters.filter(c => c !== cur).sort((p, q) => Math.hypot(q.x - k.x, q.y - k.y) - Math.hypot(p.x - k.x, p.y - k.y))[0];
    if (far) U.flyTo(far); });
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", () => { FX = fx(); motionUi(); });

  // ================================================================ a slower device: lighten the effects rather than drop frames
  const pgaps = [];
  function perfWatch(gap, moving) {
    if (!autoLiteOn || autoLite || U.reduced() || !moving) return; pgaps.push(gap); if (pgaps.length > 60) pgaps.shift();
    if (pgaps.length === 60 && pgaps.slice().sort((a, b) => a - b)[30] > 26) {
      autoLite = true; pgaps.length = 0; FX = fx();
      setTimeout(() => {                             // after this frame: never resize the canvas in the middle of drawing it
        MOTION.dprCap = 1.5; U.sharpness(); motionUi(); U.showTip("Effects lightened to keep movement smooth"); }, 0);
    }
  }

  // ================================================================ the layers, drawn by ui/universe.js each frame
  let lastF = 0;
  LAYERS.back.push(env => {                          // behind the world: sweep, tunnel light, streaks
    FX = fx(); gravFrame = false;
    measure(env.dt, env.k); vpStep(env.dt);
    const t = now(); if (lastF && t - lastF < 200) perfWatch(t - lastF, Weff > .05 || U.depth.glide || U.depth.flight || U.depth.steering); lastF = t;
    if (env.ent) { drawSweep(env.g, env.ent); return; }
    drawTunnel(env.g, t, false); drawWarp(env.g, env.dt);
  });
  LAYERS.world.push(env => {                         // in the world: entrance stars, arrival light
    const S = 1 / env.k.s;
    if (env.ent) drawIntroStars(env.g, env.ent, S); else drawArrival(env.g, S);
  });
  LAYERS.front.push(env => {                         // in front: the tunnel's darker edges, HUD, map
    if (!env.ent) drawTunnel(env.g, now(), true);
    gravLive = gravFrame; hud(); drawMini(env.k);
  });
  MOTION.busy = () => !!intro || warp > .003 || !!arrival || !!pulse || hudOn;
  MOTION.live = () => gravLive;
  MOTION.inspect = () => ({intro: intro ? intro.kind : null, introAt: intro ? intro.t0 : null, warp: Weff, acc, hud: hudOn, tunnel: smooth(.5, .92, Weff) * FX.tunnel, pulse: !!pulse,
    vp: [vpX, vpY], vpT, curl, vel: [vpx, vpy, vzS], quick: [vpx2, vpy2, vz2, vr2], pan: [panX, panY], panP: [panPX, panPY], segs: segs.slice(0, segN), trk: trk.slice(0, trkN), streakW: Weff,
    arrival: !!arrival, grav: gravLive, autoLite, map: miniOpen, level: U.level(), pref: MOTION.pref, fx: FX, stats: {...stats}, miniXf: miniXf()});
  window.JFUniverseFx = {resetStats() { Object.assign(stats, {maxW: 0, hudShown: false, tunnelMax: 0, softMax: 0, arrivals: 0, streaks: 0}); }, miniXf, startIntro, endIntro};

  // ================================================================ start
  if (U.prefs.lite === false) { autoLiteOn = false; $("autoTog").checked = false; }
  miniSize(); setMini(typeof U.prefs.map === "boolean" ? U.prefs.map : !U.narrow); motionUi();
  addEventListener("resize", () => setTimeout(() => { miniSize(); U.kick(); }, 200));
})();
