"use strict";
// Job Finder: Explore, the Universe (Phase 3A: rendering engine, camera and adaptive clustering).
// Data: /api/jobs from your own Job Finder server (results computed in memory from your private profile; nothing is stored).
// Match % and deadlines come from ui/jobmath.js, copied word for word from the Radar and Horizon screen (ui/explore.js).
// Constellations come from ui/cluster.js. Saved marks are READ from the job list's storage ("jf-local") and never written;
// this screen remembers only its own settings ("jf-universe").
//
// The approved target is design/universe-v2-reference.html. This file is built the same way (one camera, animated values,
// the same draw order), so Phase 3B can switch on the cinematic motion without a rewrite:
//   - The camera is one continuous depth (see "camera" below): every input glides or follows the fingers along it, so the
//     universe, a constellation and a job are levels of one space. Reduce Motion turns glides into short fades.
//   - Phase 3B (ui/universe-fx.js) adds V2's cinematic effects through MOTION and LAYERS: the entrance, warp streaks and
//     tunnel, the Warp Drive HUD, arrival light, pointer gravity, depth of field and the minimap. They only draw; the camera
//     stays this file's one continuous depth. View -> Motion and effects picks how much of it you get (Reduce Motion: none).
(() => {
  const J = window.JFJobs, C = window.JFCluster;
  const $ = id => document.getElementById(id);
  // MOTION: the motion setting, and the hooks ui/universe-fx.js fills in (each optional; without that file this is Phase 3A)
  const MOTION = {pref: "auto", on: {}, ent: null, busy: null, live: null, labelA: null, nebBoost: null, clusterFx: null, flights: null, dprCap: 2, inspect: null};
  const LAYERS = {back: [], world: [], front: []};
  const STORE = "jf-universe", SAVED = "jf-local";

  // ================================================================ animated values and motion
  const now = () => performance.now();
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const E = {lin: t => t, out: t => 1 - Math.pow(1 - t, 3), inOut: t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2};
  const mq = matchMedia("(prefers-reduced-motion: reduce)");
  const level = () => MOTION.pref === "auto" ? (mq.matches ? "reduced" : "full") : MOTION.pref;   // full | balanced | minimal | reduced
  const reduced = () => level() === "reduced";
  const glides = () => !reduced();                  // the camera glides (V2 timings) unless motion is reduced
  const fxHook = (name, ...a) => { const f = MOTION.on[name]; return f ? f(...a) : undefined; };
  const V = {};                                     // every move starts from wherever the value is now
  function val(k, d = 0) { const s = V[k]; if (!s) return d; if (!s.a) return s.v; const t = (now() - s.a.t0) / s.a.ms;
    if (t <= 0) return s.a.from; if (t >= 1) { s.v = s.a.to; s.a = null; return s.v; } return s.a.from + (s.a.to - s.a.from) * s.a.ease(t); }
  function set(k, v) { V[k] = {v, a: null}; }
  function tween(k, to, ms, ease = E.inOut, delay = 0) {
    const from = val(k, to); if (!glides()) { ms = 0; delay = 0; }
    V[k] = {v: from, a: ms <= 0 && delay <= 0 ? null : {from, to, t0: now() + delay, ms: Math.max(1, ms), ease}}; if (!V[k].a) V[k].v = to; kick();
  }
  const moving = () => Object.values(V).some(s => s.a);
  function fadeSwap() { if (glides()) return; const cv = $("cv"); cv.classList.add("fade"); clearTimeout(fadeSwap.t); fadeSwap.t = setTimeout(() => cv.classList.remove("fade"), 40); }

  // ================================================================ state
  let all = [], view = [], clusters = [], byKey = new Map(), data = null, stateSig = "";
  let mode = "universe", cur = null, selJob = null, hover = null, hoverStar = null, rippleAt = 0, panelOpen = false;
  let uniCam = {x: 0, y: 0, s: 1}, wb = {x0: -1300, x1: 1300, y0: -1000, y1: 1000};
  const prefs = (() => { let v = {}; try { v = JSON.parse(localStorage.getItem(STORE) || "{}") || {}; } catch (e) {} return v; })();
  const opts = {lens: C.LENSES[prefs.lens] ? prefs.lens : "department", chip: ["all", "top", "soon", "saved"].includes(prefs.chip) ? prefs.chip : "all",
    threshold: Number.isFinite(prefs.threshold) && prefs.threshold >= .5 && prefs.threshold <= 1 ? prefs.threshold : .9};
  if (["auto", "full", "balanced", "minimal", "reduced"].includes(prefs.motion)) MOTION.pref = prefs.motion;
  function remember(extra) { Object.assign(prefs, {lens: opts.lens, chip: opts.chip, threshold: opts.threshold}, extra || {});
    try { localStorage.setItem(STORE, JSON.stringify(prefs)); } catch (e) {} }
  function savedKeys() { try { const v = JSON.parse(localStorage.getItem(SAVED) || "{}"); return new Set(Array.isArray(v.saved) ? v.saved : []); } catch (e) { return new Set(); } }

  // ================================================================ canvas and camera
  const cv = $("cv"); let g = cv.getContext("2d");   // let: a constellation's image is drawn by the same code into its own canvas
  let W = 0, H = 0, DPR = 1, narrow = false;
  const R = C.R, RL = C.RL;
  function size() { DPR = Math.min(MOTION.dprCap, devicePixelRatio || 1); W = innerWidth; H = innerHeight; narrow = W < 640; cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); }
  const topSpace = () => Math.ceil($("bar").getBoundingClientRect().bottom) + 12;
  const botSpace = () => narrow || W < 1000 ? 100 : 66;
  const stretch = () => (W > H * 1.15 ? 1.3 : 1);
  function placeBar() { $("bar").style.top = Math.ceil(document.querySelector(".top").getBoundingClientRect().bottom + 10) + "px"; }
  function fitUniverse() {
    if (!clusters.length) return {x: 0, y: 0, s: 1};
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of clusters) { x0 = Math.min(x0, c.x - c.sz - 120); x1 = Math.max(x1, c.x + c.sz + 120); y0 = Math.min(y0, c.y - c.sz - 40); y1 = Math.max(y1, c.y + c.sz + 70); }
    x0 = Math.min(x0, -200); x1 = Math.max(x1, 200); y0 = Math.min(y0, -200); y1 = Math.max(y1, 200); wb = {x0, x1, y0, y1};
    const aw = W - 32, ah = Math.max(120, H - topSpace() - botSpace()), s = Math.min(aw / (x1 - x0), ah / (y1 - y0));
    return {x: (x0 + x1) / 2, y: (y0 + y1) / 2 - (topSpace() - botSpace()) / 2 / s, s};
  }
  const conScale = () => { const ah = Math.max(120, H - topSpace() - botSpace()); return Math.min((W - 40) / 2, ah / 2) * .86 / (RL * 1.08); };
  function conCam(c, s = conScale()) { return {x: c.x, y: c.y - (topSpace() - botSpace()) / 2 / s, s}; }
  function starCam(c, j, s = conScale() * 1.18) {
    const p = c.pos.get(j.key), wx = c.x + p.lx, wy = c.y + p.ly;
    const tx = narrow ? W / 2 : (W - 410) / 2 + 8, ty = narrow ? topSpace() + (H * .42 - topSpace()) / 2 + 20 : (topSpace() + H - botSpace()) / 2;
    return {x: wx - (tx - W / 2) / s, y: wy - (ty - H / 2) / s, s};
  }
  function toScreen(x, y, k = cam()) { return [(x - k.x) * k.s + W / 2, (y - k.y) * k.s + H / 2]; }
  const starXY = (c, j) => { const p = c.pos.get(j.key); return [c.x + p.lx, c.y + p.ly]; };

  // ================================================================ camera: one continuous depth, from the universe to a job
  // Depth Z is the zoom on a log scale, carried on through two continuous transformations:
  //   Z <= Z0      the universe: plain zoom toward the pointer or the fingers (camera scale e^Z)
  //   Z0 .. Z1     approaching constellation F: its stars spread out to their Radar places, the others recede and dim; going
  //                in draws the camera toward F's centre (coming back out leaves it where you are)
  //   Z1 .. Zs0    inside F: zoom and pan its Radar
  //   Zs0 .. Zs1   approaching job S: S brightens, the others dim, and going in draws the camera toward S
  //   Zs1 ..       the job: its details open once you rest there (at once after a tap)
  // Every input (pinch, wheel, trackpad, keys, buttons, taps, search) only moves Z and the pan anchor, so every path is the
  // same continuous transformation and can be stopped or reversed at any moment. Letting go half-way settles to the nearer
  // level. One gesture moves at most one level, and a job opens only at rest, so a fast pinch or scroll momentum cannot open
  // one by accident.
  const LN = Math.log, D_IN = 1.3 * LN(2.4), D_JOB = LN(1.5), REST_MS = 250, IDLE_MS = 160;   // P1.1: the approach has 1.3x the depth
  // P1.1, one continuous journey in three stages of the same depth (the approach value t from 0 to 1, driven only by zoom):
  //   0 - APPROACH   the chosen constellation becomes the focus: it grows, its glow brightens and tightens, its label card
  //                  shows, the others recede. It stays one disc: no star leaves it yet.
  //   APPROACH - UNFOLD   its stars leave along their curved paths, easing in and out (no sudden start).
  //   UNFOLD - 1     its match rings and the job titles fade in.
  // Every value below is a smooth function of t, so the stages blend into each other and reverse exactly.
  const APPROACH = .4, UNFOLD = .85;
  const nav = {Z: 0, Zt: 0, Zraw: 0, tau: 110, mx: 0, my: 0, wx: 0, wy: 0, vz: 0, vx: 0, vy: 0, F: null, S: null,
    glide: null, flight: null, touches: 0, lastInput: -1e9, gesture: null, tipped: false, zA: null, sA: null, sB: null};
  const camNow = {x: 0, y: 0, s: 1, r: 0}, DEPTH = {t: 0, f: 0};
  const Z0 = () => LN(uniCam.s * 1.35), Z1 = () => Z0() + D_IN, Zs0 = () => Z1() + LN(1.5), Zs1 = () => Zs0() + D_JOB;
  // R0: zoom responds everywhere. In the universe you can zoom to about 2.6x even with no constellation under your fingers
  // (V2's range), and inside a constellation to about 2.4x with no star under them; going INTO a level still needs a target.
  // The approach into a constellation (or a job) starts from wherever you were when it was picked (zA / sA), so picking a
  // target after zooming freely never makes the stars jump: they unfold over the depth that is left.
  const ZU = () => LN(uniCam.s * 2.6), ZC = () => Z1() + LN(2.4);
  const zA = () => nav.zA == null ? Z0() : nav.zA, sA = () => nav.sA == null ? Zs0() : nav.sA;
  const sB = () => nav.sB == null ? Zs1() : nav.sB;   // where this trip's job level ends: normally Zs1, later when a star is picked from deep zoom
  const ZLO = () => LN(uniCam.s * .6), zHi = () => !nav.F ? ZU() : !nav.S ? ZC() : sB() + LN(1.8);
  const openAt = () => Math.exp(Z0());
  function logScale(Z) {                            // depth -> camera scale; the same zoom rate on both sides of the approach
    const z0 = Z0(); if (Z <= z0) return Z;
    const c1 = LN(conScale()), z1 = z0 + D_IN; if (Z >= z1) return c1 + (Z - z1);
    // P1.1: inside the approach the scale blends from the universe's line (scale = depth) to the constellation's, with the
    // zoom rate 1 at both edges as outside. The blend's own rate rises and falls at a constant pace over the first and last
    // quarter (a trapezoid): with 1.3x the depth this gives gentler changes of pace than R0's curve at the edges, and a
    // smaller dip in the middle (where the framing is close to the approach's start, R0 briefly zoomed back out there).
    const t = (Z - z0) / D_IN, r = .25, h = 1 / (1 - r);
    const w = t < r ? h * t * t / (2 * r) : t > 1 - r ? 1 - h * (1 - t) * (1 - t) / (2 * r) : h * r / 2 + h * (t - r);
    return Z + w * (c1 - z1);
  }
  const tIn = Z => smooth(0, 1, (Z - zA()) / (Z1() - zA())), fJob = Z => smooth(0, 1, (Z - sA()) / (sB() - sA()));
  const levelOf = Z => Z < Z1() - 1e-6 ? 0 : Z < Zs1() - 1e-6 ? 1 : 2;
  const cam = () => ({x: camNow.x, y: camNow.y, s: camNow.s});
  const freeXY = s => [nav.wx - (nav.mx - W / 2) / s, nav.wy - (nav.my - H / 2) / s];
  function anchor(mx, my) {                         // a new anchor point under the pointer or fingers, without moving the camera
    nav.mx = mx; nav.my = my; nav.wx = camNow.x + (mx - W / 2) / camNow.s; nav.wy = camNow.y + (my - H / 2) / camNow.s;
  }
  function place(k) { nav.mx = W / 2; nav.my = H / 2; nav.wx = k.x; nav.wy = k.y; camNow.x = k.x; camNow.y = k.y; camNow.s = Math.exp(logScale(nav.Z)); }
  function band(z) {                                // soft limits: past a limit the zoom resists, then eases back when you let go
    const lo = ZLO(), hi = zHi(), k = .14;
    if (z > hi) return hi + k * (1 - Math.exp(-(z - hi) / k));
    if (z < lo) return lo - k * (1 - Math.exp(-(lo - z) / k));
    return z;
  }
  function clampPan(x, y) {
    if (!nav.F || DEPTH.t < .5) return [clamp(x, wb.x0, wb.x1), clamp(y, wb.y0, wb.y1)];
    const c = nav.F, m = RL * 1.15; return [clamp(x, c.x - m, c.x + m), clamp(y, c.y - m, c.y + m)];
  }
  function touchGesture(kind) {                     // a pinch, a burst of scroll steps, a drag or one key press
    const t = now();
    if (!nav.gesture || nav.gesture.kind !== kind || t - nav.lastInput > 300) { nav.gesture = {kind, level: levelOf(nav.Z)}; nav.tipped = false; }
    nav.lastInput = t;
  }
  function interrupt() {                            // any new input stops a glide, trip or drift at once, where it is
    if (nav.glide || nav.flight) { nav.glide = null; nav.flight = null; nav.Zt = nav.Zraw = nav.Z; }
    if (nav.F && nav.zA != null && nav.zA > nav.Z) nav.zA = Math.max(Z0(), nav.Z);    // a stopped trip that had dipped below its start
    nav.vz = nav.vx = nav.vy = 0;
  }
  function choose(z, mx, my, src, inward = true) {  // zooming in past a level's start picks what you are heading for
    if (!inward) return;
    const keyish = src === "key" || src === "button";
    if (z > Z0() && !nav.F) {
      nav.F = candidate(mx, my, keyish); nav.S = null; nav.sA = nav.sB = null;
      if (nav.F) nav.zA = Math.max(Z0(), Math.min(z, nav.Z));
      else if (z >= ZU() - .02 && !nav.tipped) { nav.tipped = true; showTip(narrow || coarse ? "Pinch over a constellation to go into it" : "Point at a constellation to go into it"); }
    }
    // a job: the star nearest the fingers, found within a reach that grows as you zoom closer (one level per gesture still)
    if (nav.F && z > Zs0() && !nav.S && nav.gesture && nav.gesture.level >= 1) {
      const deep = nav.Z >= Zs1() - .12;           // already zoomed in close between stars: the job level starts from here
      const reach = (keyish ? 90 : 56) + 300 * (deep ? 1 : clamp((z - Zs0()) / (Zs1() - .12 - Zs0())));
      nav.S = starNear(mx, my, reach);
      if (nav.S && deep) { nav.sA = nav.Z; nav.sB = nav.Z + .4; }
      else if (nav.S) { nav.sA = Math.min(Math.max(Zs0(), Math.min(z, nav.Z)), Zs1() - .12); nav.sB = null; }
    }
  }
  function zoomInput(dl, mx, my, src) {             // dl: change in log scale; src: wheel | trackpad | key | button
    if (!dl || !clusters.length) return;
    hidePreview(); hideChooser(); hideResults();
    if (src === "key" || src === "button") { stepZoom(Math.sign(dl), mx, my, src); return; }
    interrupt(); touchGesture("wheel"); anchor(mx, my);
    nav.tau = reduced() ? 0 : src === "trackpad" ? 60 : 110;
    const raw = nav.Zraw + dl; choose(raw, mx, my, src, dl > 0);
    nav.Zraw = clamp(raw, ZLO() - .5, zHi() + .5); nav.Zt = band(nav.Zraw);
    afterMove(); kick();
  }
  function stepZoom(dir, mx, my, src) {             // keys and buttons: one smooth step, never stopping half-way into a level
    interrupt(); nav.gesture = {kind: src, level: levelOf(nav.Z)}; nav.lastInput = now(); nav.tipped = false; anchor(mx, my);
    let z = nav.Z + dir * .42; choose(z, mx, my, src, dir > 0);
    if (dir > 0) { if (nav.F && z > zA() && z < Z1()) z = Z1(); if (nav.S && z > sA() && z < sB()) z = sB(); }
    else if (nav.S && z > sA() && z < sB()) z = sA() - .01; else if (nav.F && z > zA() && z < Z1()) z = zA() - .02;
    z = clamp(z, ZLO(), zHi());
    glideTo(z, 380, {then: nav.S && z >= sB() - 1e-6 ? openJob : null});
  }
  function panInput(dx, dy) { interrupt(); touchGesture("pan"); anchor(W / 2, H / 2); nav.wx -= dx / camNow.s; nav.wy -= dy / camNow.s; afterMove(); kick(); }
  const deeper = (a, b) => { const lo = Math.min(a, b), hi = Math.max(a, b);   // P1.1: a timed move that crosses the 1.3x deeper approach
    return 1 + .3 * Math.max(0, Math.min(hi, Z1()) - Math.max(lo, Z0())) / Math.max(hi - lo, 1e-6); };   // lasts longer by the same share
  function glideTo(z, ms, o = {}) {                 // a timed camera move along the same depth (taps, buttons, keys, settling)
    if (!glides()) { ms = 0; fadeSwap(); }
    else ms *= deeper(nav.Z, z);                    // so no glide is faster than before
    nav.vz = nav.vx = nav.vy = 0;
    if (o.pan) anchor(W / 2, H / 2);
    nav.glide = {from: nav.Z, to: z, t0: now() - (ms ? 0 : 2), ms: Math.max(1, ms), pull: o.pull || null, then: o.then || null, next: o.next || null,
      pan: o.pan ? {ax: nav.wx, ay: nav.wy, bx: o.pan.x, by: o.pan.y} : null};
    nav.Zt = nav.Zraw = z; afterMove(); kick();
    if (!ms) { navStep(0); levelState(); }          // reduced motion: there at once
  }
  function candidate(mx, my, keyish) {
    const k = cam(); let best = null, bd = Infinity;
    for (const c of clusters) { const [x, y] = toScreen(c.x, c.y, k), d = Math.hypot(x - mx, y - my); if (d < c.sz * k.s + 40 && d < bd) { bd = d; best = c; } }
    if (!best) for (const c of clusters) { const [x, y] = toScreen(c.x, c.y, k), d = Math.hypot(x - mx, y - my); if (d < Math.min(W, H) * (keyish ? .4 : .22) && d < bd) { bd = d; best = c; } }
    return best;
  }
  function starNear(x, y, r) { const c = nav.F; if (!c) return null; const k = cam(); let best = null, bd = r;
    for (const j of c.members) { const [sx, sy] = toScreen(...starXY(c, j), k), d = Math.hypot(sx - x, sy - y); if (d < bd) { bd = d; best = j; } } return best; }
  function pullInto(Zp, Zn, a, b, target) {         // the part of this move inside [a, b] draws the camera toward target, landing on it at b
    const p = clamp(Zp, a, b), n = clamp(Zn, a, b); if (n <= p) return;
    const frac = (n - p) / (b - p), s = Math.exp(logScale(Zn)), T = target(s), [fx, fy] = freeXY(s);
    nav.wx += (T.x - fx) * frac; nav.wy += (T.y - fy) * frac;
  }
  function navStep(dt) {
    const Zp = nav.Z, t = now();
    if (nav.flight) {                               // a long trip: across the universe with a little pull back, then in
      const f = nav.flight, e = clamp((t - f.t0) / f.ms), q = E.inOut(e);
      nav.Z = nav.Zt = nav.Zraw = f.az + (f.bz - f.az) * q - f.hump * Math.sin(Math.PI * q);
      nav.mx = W / 2; nav.my = H / 2; nav.wx = f.ax + (f.bx - f.ax) * q; nav.wy = f.ay + (f.by - f.ay) * q;
      if (e >= 1) { nav.flight = null; nav.Z = nav.Zt = nav.Zraw = f.bz; }
    } else if (nav.glide) {
      const gl = nav.glide, e = clamp((t - gl.t0) / gl.ms);
      nav.Z = gl.from + (gl.to - gl.from) * E.inOut(e);
      if (gl.pan) { nav.mx = W / 2; nav.my = H / 2; nav.wx = gl.pan.ax + (gl.pan.bx - gl.pan.ax) * E.inOut(e); nav.wy = gl.pan.ay + (gl.pan.by - gl.pan.ay) * E.inOut(e); }
      if (gl.pull && Math.abs(gl.to - Zp) > 1e-9) { const s = Math.exp(logScale(nav.Z)), [fx, fy] = freeXY(s), fr = clamp((nav.Z - Zp) / (gl.to - Zp));
        nav.wx += (gl.pull.x - fx) * fr; nav.wy += (gl.pull.y - fy) * fr; }
      if (e >= 1) { nav.glide = null; nav.Z = nav.Zt = nav.Zraw = gl.to; lastGlide = gl; }
    } else {
      if (nav.vz) { nav.Zraw += nav.vz * dt / 1000; nav.Zt = band(nav.Zraw); nav.vz *= Math.exp(-dt / 160); if (Math.abs(nav.vz) < .03) nav.vz = 0; }
      const a = nav.tau <= 0 ? 1 : 1 - Math.exp(-dt / nav.tau);
      nav.Z += (nav.Zt - nav.Z) * a; if (Math.abs(nav.Zt - nav.Z) < 1e-4) nav.Z = nav.Zt;
    }
    const s = Math.exp(logScale(nav.Z));
    if (nav.vx || nav.vy) { nav.wx -= nav.vx * dt / 1000 / s; nav.wy -= nav.vy * dt / 1000 / s; const d = Math.exp(-dt / 200); nav.vx *= d; nav.vy *= d;
      if (Math.hypot(nav.vx, nav.vy) < 12) nav.vx = nav.vy = 0; }
    if (nav.Z > Zp && nav.F) {                      // going in: drawn toward the constellation, then toward the job
      pullInto(Zp, nav.Z, zA(), Z1(), s2 => conCam(nav.F, s2));
      if (nav.S) pullInto(Zp, nav.Z, sA(), sB(), s2 => starCam(nav.F, nav.S, s2));
    }
    const [x, y] = freeXY(s), [x2, y2] = clampPan(x, y);
    if (x2 !== x) { nav.wx += x2 - x; nav.vx = 0; } if (y2 !== y) { nav.wy += y2 - y; nav.vy = 0; }
    camNow.x = x2; camNow.y = y2; camNow.s = s;
    const going = nav.flight ? nav.flight.bz : nav.glide ? nav.glide.to : nav.Zt;  // leaving a level forgets what you were heading for
    if (nav.S && nav.Z <= sA() + 1e-6 && going <= sA() + 1e-6) { nav.S = null; nav.sA = nav.sB = null; }
    if (nav.F && nav.Z <= zA() + 1e-6 && going <= zA() + 1e-6) { nav.F = null; nav.S = null; nav.zA = null; nav.sA = nav.sB = null; }
    if (panelOpen && (!nav.S || nav.Z < sA() + .5 * (sB() - sA()))) closeJob();
    touchWatch(t);
    if (!nav.glide) { const gl = lastGlide; if (gl) { lastGlide = null; if (gl.next) gl.next(); else if (gl.then) gl.then(); } }
    settle(t);
  }
  let lastGlide = null;
  const navBusy = () => !!(nav.glide || nav.flight || !!nav.vz || !!nav.vx || !!nav.vy || nav.touches > 0 || Math.abs(nav.Zt - nav.Z) > 1e-3 || now() - nav.lastInput < IDLE_MS
    || (nav.S && !panelOpen && nav.Z >= sB() - 1e-3 && now() - nav.lastInput < REST_MS + 50));
  function settle(t) {                              // at rest: finish a half-way approach to the nearer level, ease back from a soft limit
    if (nav.glide || nav.flight || nav.vz || nav.touches || nav.vx || nav.vy || Math.abs(nav.Zt - nav.Z) > 1e-3 || t - nav.lastInput < IDLE_MS) return;
    const z = nav.Z, lo = ZLO(), hi = zHi();
    if (z > hi + 1e-4) { glideTo(hi, 260); return; }
    if (z < lo - 1e-4) { glideTo(lo, 260); return; }
    if (nav.F) { const tt = (z - zA()) / (Z1() - zA()); if (tt > 1e-3 && tt < 1 - 1e-3) { glideTo(tt >= .45 ? Z1() : zA() - .01, 260 + 320 * (tt >= .45 ? 1 - tt : tt)); return; } }
    if (nav.S) { const ff = (z - sA()) / (sB() - sA()); if (ff > 1e-3 && ff < 1 - 1e-3) { glideTo(ff >= .5 ? sB() : sA() - .01, 220 + 220 * (ff >= .5 ? 1 - ff : ff)); return; } }
    if (nav.S && !panelOpen && z >= sB() - 1e-3 && t - nav.lastInput >= REST_MS) openJob();     // a deliberate zoom, then a rest
  }
  function resetView() { closeJob(); interrupt(); if (nav.F) closeCluster(); else glideTo(LN(uniCam.s), 600, {pull: {x: uniCam.x, y: uniCam.y}}); }
  const visualCentre = () => [W / 2, (topSpace() + H - botSpace()) / 2];
  function keyAnchor() {
    const b = document.activeElement;
    if (b && b.dataset && b.dataset.cl) { const c = clusters.find(c => c.id === b.dataset.cl); if (c) return toScreen(c.x, c.y); }
    if (b && b.dataset && b.dataset.j && nav.F) { const j = byKey.get(b.dataset.j); if (j && nav.F.pos.has(j.key)) return toScreen(...starXY(nav.F, j)); }
    if (nav.S && nav.F) return toScreen(...starXY(nav.F, nav.S));
    return visualCentre();
  }
  // level state seen by the rest of the page, from the depth
  let arrived = null;
  function levelState() {
    DEPTH.t = nav.F ? tIn(nav.Z) : 0; DEPTH.f = nav.F && nav.S ? fJob(nav.Z) : 0;
    if (!nav.F || DEPTH.t < .5) arrived = null;     // arriving inside a constellation (any way in): 3B's arrival light
    else if (arrived !== nav.F && DEPTH.t > .995 && !nav.glide && !nav.flight) { arrived = nav.F; fxHook("arrive", nav.F); }
    const m = DEPTH.t >= .5 ? (panelOpen ? "star" : "constellation") : "universe", c = DEPTH.t >= .5 ? nav.F : null;
    if (m !== mode || c !== cur) {
      const was = cur; mode = m; cur = c; updateChrome(); afterMove();
      if (c && c !== was) announce(`${c.name}: ${c.n} jobs`); else if (!c && was) announce("Universe");
      if (glides()) document.querySelector(".heads").animate([{opacity: .2}, {opacity: 1}], {duration: 260, easing: "ease-out"});
    }
  }

  // ================================================================ drawing
  const sprites = new Map();
  function sprite(col) {
    if (sprites.has(col)) return sprites.get(col);
    const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"), rg = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    rg.addColorStop(0, col); rg.addColorStop(.18, col + "cc"); rg.addColorStop(.45, col + "33"); rg.addColorStop(1, col + "00"); x.fillStyle = rg; x.fillRect(0, 0, 128, 128);
    sprites.set(col, c); return c;
  }
  function glow(x, y, r, col, a) { if (a <= .003 || r <= 0) return; g.globalAlpha = a; g.drawImage(sprite(col), x - r, y - r, r * 2, r * 2); g.globalAlpha = 1; }
  function dot(x, y, r, col, a) { if (a <= .003) return; g.globalAlpha = a; g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill(); g.globalAlpha = 1; }
  const MINT = "#67d8c6", PAST = "#8f97a8";
  const DUST_A = [.14, .23, .32, .41];
  const dust = Array.from({length: 220}, (_, i) => ({x: C.hash("x" + i), y: C.hash("y" + i), d: C.hash("d" + i) < .5 ? .25 : .55, b: Math.min(3, Math.floor(C.hash("a" + i) * 4)), s: C.hash("s" + i) < .9 ? 1 : 1.8}));
  const nebEls = [$("neb1"), $("neb2")];
  function nebula(x, y, r1, a1, r2, a2) {            // place the two composited nebula lights (no painting)
    [[r1, a1], [r2, a2]].forEach(([r, a], i) => { const e = nebEls[i], d = Math.round(r * 2);
      if (e._d !== d) { e.style.width = e.style.height = d + "px"; e._d = d; }
      e.style.transform = `translate(${(x - r).toFixed(1)}px, ${(y - r).toFixed(1)}px)`; e.style.opacity = a.toFixed(3); });
  }
  const colOf = j => j._past ? PAST : C.empColour(j.source);
  const clusterColour = c => c.emp ? C.empColour(c.emp) : "#dfe4ee";
  const pctR = m => Math.round(m * 100);
  let labelsDrawn = 0, frameLog = [], lastFrame = 0, entOn = false;

  function draw(dt, busy) {
    const t0 = now(), ent = MOTION.ent ? MOTION.ent() : null, k = cam(), env = {dt, k, W, H, g, ent, busy};   // ent: 3B's entrance, if playing
    entOn = !!ent;
    g.setTransform(DPR, 0, 0, DPR, 0, 0); g.clearRect(0, 0, W, H);   // the sky's gradient is the stage's own CSS background
    const [ux, uy] = toScreen(0, 0, k), neb = ent ? ent.neb : .35 + .1 * (1 - DEPTH.t) + (MOTION.nebBoost ? MOTION.nebBoost() : 0);
    nebula(ux, uy, Math.max(W, H) * .55, .5 * neb, Math.max(W, H) * .25, .12 * neb);
    const dp = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];   // dust, drawn as four batches by brightness
    for (const p of dust) { const px = ((p.x * W * 1.4 - k.x * k.s * p.d * .15) % (W * 1.4) + W * 1.4) % (W * 1.4) - W * .2, py = ((p.y * H * 1.4 - k.y * k.s * p.d * .15) % (H * 1.4) + H * 1.4) % (H * 1.4) - H * .2;
      dp[p.b].rect(px, py, p.s, p.s); }
    const da = ent ? ent.bg : 1;
    g.fillStyle = "#fff"; dp.forEach((path, i) => { g.globalAlpha = DUST_A[i] * da; g.fill(path); }); g.globalAlpha = 1;
    const tA = now();
    for (const f of LAYERS.back) f(env);
    g.save(); g.translate(W / 2, H / 2); if (camNow.r) g.rotate(camNow.r); g.scale(k.s, k.s); g.translate(-k.x, -k.y);
    const S = 1 / k.s, dim = DEPTH.t, rec = DEPTH.t, zu = k.s / uniCam.s;
    g.strokeStyle = `rgba(255,255,255,${.07 * (1 - .6 * dim) * (ent ? ent.ui : 1)})`; g.lineWidth = S;
    for (const f of [.4, .62, .84, 1]) { g.beginPath(); g.ellipse(0, 0, R * f * stretch(), R * f, 0, 0, 6.2832); g.stroke(); }
    const coreA = (1 - .85 * dim) * (ent ? ent.core : 1);   // inside a constellation, its own centre stands for you
    glow(0, 0, 70 * S * (1 + (ent ? ent.bloom : 0)), MINT, .55 * coreA); dot(0, 0, 6 * S * (ent ? ent.coreR : 1), MINT, coreA);
    if (ent && ent.lines > .003) { g.strokeStyle = `rgba(103,216,198,${.1 * ent.lines})`; g.lineWidth = S; g.beginPath();
      for (const c of clusters) { g.moveTo(0, 0); g.lineTo(c.x, c.y); } g.stroke(); }
    const ox = nav.F ? nav.F.x : 0, oy = nav.F ? nav.F.y : 0, pre = smooth(0, APPROACH, DEPTH.t);   // P1.1: the others recede by APPROACH
    const posOf = c => { if (rec <= 0) return [c.x, c.y]; const dx = c.x - ox, dy = c.y - oy, d = Math.hypot(dx, dy) || 1, want = Math.max(d, RL * 1.22 + c.sz);
      const f = 1 + (want / d - 1) * pre; return [ox + dx * f, oy + dy * f]; };
    LOOK.othersA = 1 - .84 * pre; LOOK.discA = 0; LOOK.focusA = 0;
    const vis = [];
    for (const c of clusters) {
      const u = c === nav.F ? DEPTH.t : 0, lit = c === nav.F, [x, y] = posOf(c);
      let a = ent ? ent.cl : 1; if (!lit) a *= 1 - .84 * pre; a *= 1 - smooth(APPROACH, APPROACH + .3, u);     // P1.1: the disc stays whole until APPROACH
      vis.push({c, x, y, a, u, lit, hot: !ent && mode === "universe" && hover === c});
    }
    planImages(vis.filter(v => v.a > .01), k, S, zu, busy);   // which images to redraw this frame, most visible first
    for (const {c, x, y, a: a0, u, lit} of vis) {
      let a = a0;
      if (lit && u > 0 && !ent) focusGlow(c, x, y, u, S);
      if (lit) LOOK.discA = a;
      if (a <= .01) continue;
      const fx = MOTION.clusterFx && !ent ? MOTION.clusterFx(c, x, y, k) : null;     // 3B: depth of field and pointer gravity
      if (fx) fx.before(g, a, S);
      drawCluster(c, x, y, fx ? a * fx.keep : a, S, !ent && mode === "universe" && hover === c, zu, busy);
    }
    if (nav.F && DEPTH.t > .001) drawConstellation(nav.F, DEPTH.t, S);
    for (const f of LAYERS.world) f(env);
    g.restore(); const tB = now();
    for (const f of LAYERS.front) f(env);
    labelsDrawn = 0;
    const la = (MOTION.labelA ? MOTION.labelA() : 1) * (ent ? ent.ui : 1);   // 3B: labels step aside while travelling fast
    if (dim < .35) drawLabels(k, (1 - smooth(0, .35, dim)) * smooth(.72, .9, zu) * la, zu);      // labels give way as you go in
    if (nav.F && dim > UNFOLD - .05) drawStarLabels(nav.F, k, smooth(UNFOLD - .05, 1, dim) * la);       // and job titles appear (P1.1: once settling)
    if (nav.F && dim > .001 && dim < UNFOLD && !ent) {   // P1.1: the destination's card stays while travelling
      const out = 1 - smooth(APPROACH + .1, UNFOLD - .05, dim);
      drawCard(nav.F, k, smooth(0, .25, dim) * out, (1 - smooth(0, .35, dim)) * smooth(.72, .9, zu) * la * out);
    }
    else LOOK.cardA = 0;
    const tC = now(); frameLog.push({sky: tA - t0, world: tB - tA, labels: tC - tB, dt: tC - t0, gap: lastFrame && t0 - lastFrame < 250 ? t0 - lastFrame : 0}); if (frameLog.length > 240) frameLog.shift(); lastFrame = t0;
  }
  // ---- constellation images. Each constellation (glow, disc, match ring, stars, count, badge) is drawn once into its own
  // image at its on-screen size and device resolution, then placed with one drawImage per frame. At rest the image is redrawn
  // at the exact size (within 1%), so it is as sharp as drawing directly; while the camera moves, an image up to 14% off in
  // size (or a few stars short, between zoom steps) is reused, and at most 4 images are redrawn per frame. One image per constellation, under a memory cap; very large ones (close
  // zoom) and the one under the pointer are drawn directly. Cleared whenever the constellations are rebuilt.
  // P1.1 repair (4 Nov): which images are redrawn in a frame is planned first (planImages), within a budget of device pixels
  // per frame (IMG_PX_REST at rest, IMG_PX_MOVING while moving, always at least one image), most visible first: the
  // constellation you are in or pointing at, then by size on screen times brightness (images that do not exist yet are always
  // made at once, as before: drawing them directly instead would cost as much, every frame). Before, every
  // image was redrawn in the one frame after the camera stopped (16-20 at once: frames of 50-77 ms at 1.5x display scaling).
  // The plan is made again every frame from what is on screen now, so there is never a backlog of outdated work.
  const cimg = new Map(); let cimgPx = 0, imagesOn = true, imgGrant = null, imgPending = false;
  const IMG_STEP = 32, IMG_SLACK = 6, IMG_MAX_SIDE = 1024, IMG_MAX_PX = 8e6;   // 1/32-octave sizes; reuse within 6 steps while moving
  const IMG_PX_REST = 1.0e6, IMG_PX_MOVING = .5e6;
  const ndOf = (c, zu) => Math.min(c.members.length, 18 + Math.round(30 * smooth(1, 1.45, zu)));    // closer in, more of its stars resolve
  function imgSpec(c, S, zu) {                       // the image a constellation needs now: its size step, its stars, its pixels
    const b = Math.round(Math.log2(c.sz / S) * IMG_STEP), sc = 2 ** (b / IMG_STEP) / c.sz, half = c.sz * 2.8 * sc + 3;
    return {b, nd: ndOf(c, zu), sc, half, side: Math.ceil(2 * half * DPR)};
  }
  function planImages(vis, k, S, zu, busy) {         // vis: [{c, x, y, a}] about to be drawn this frame
    imgGrant = new Set(); imgPending = false;
    if (!imagesOn) return;
    const want = [];
    for (const v of vis) {
      if (v.hot) continue;                           // drawn directly
      const sp = imgSpec(v.c, S, zu), old = cimg.get(v.c.id);
      if (sp.side > IMG_MAX_SIDE) continue;          // too large for an image: drawn directly, as before
      if (old && old.nd === sp.nd && old.b === sp.b) continue;            // already exact: nothing to do
      if (old && busy && Math.abs(old.b - sp.b) <= IMG_SLACK) continue;   // close enough while moving
      const [sx, sy] = toScreen(v.x, v.y, k), r = sp.half;
      const onScreen = sx + r > 0 && sx - r < W && sy + r > 0 && sy - r < H;
      if (!onScreen && old) continue;                // off screen: keep the old one, redraw only when it comes into view
      if (!old) { imgGrant.add(v.c); continue; }     // a missing image is always made: drawing it directly instead costs as
                                                     // much, and again every frame until it exists (first load, a rebuild)
      const pri = (v.c === nav.F || v.c === hover ? 2e9 : 0) + Math.min(r * r, 1e8) * v.a;
      want.push({c: v.c, px: sp.side * sp.side, pri});
    }
    want.sort((p, q) => q.pri - p.pri);
    let px = busy ? IMG_PX_MOVING : IMG_PX_REST;
    let given = 0;
    for (const w of want) {
      if (given && px - w.px < 0) { imgPending = true; continue; }   // over budget: next frame (at least one per frame)
      imgGrant.add(w.c); px -= w.px; given++;
    }
  }
  function clusterImage(c, S, zu, busy) {
    const sp = imgSpec(c, S, zu), b = sp.b, nd = sp.nd, old = cimg.get(c.id);
    if (old && old.nd === nd && old.b === b) return old;
    if (!imgGrant || !imgGrant.has(c)) return old || null;   // not planned this frame: the current image, sharp again shortly
    const sc = sp.sc, half = sp.half, side = sp.side;     // sc: screen px per world unit
    if (side > IMG_MAX_SIDE) return null;
    if (old) { cimg.delete(c.id); cimgPx -= old.px; }
    if (cimgPx + side * side > IMG_MAX_PX) return null;
    const cnv = old ? old.cnv : document.createElement("canvas");      // reuse its canvas: no new memory each time it is redrawn
    const ctx = cnv.getContext("2d");
    if (cnv.width !== side) cnv.width = cnv.height = side; else { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, side, side); }
    ctx.setTransform(DPR * sc, 0, 0, DPR * sc, side / 2, side / 2);
    const main = g; g = ctx;
    try { paintCluster(c, 0, 0, 1, 1 / sc, false, nd); } finally { g = main; }
    const im = {cnv, b, nd, w: side / (DPR * sc), px: side * side}; cimg.set(c.id, im); cimgPx += im.px; return im;
  }
  function clearImages() { for (const im of cimg.values()) im.cnv.width = im.cnv.height = 0; cimg.clear(); cimgPx = 0; }   // release their memory now
  // ---- P1.1: the approach's focus. What the last frame showed is kept in LOOK for the checks (JFUniverseInspect.look()).
  const LOOK = {othersA: 1, discA: 1, focusA: 0, cardA: 0, card: null, labelShown: false};
  function focusGlow(c, x, y, u, S) {               // the chosen constellation becomes the focus: a glow that brightens and tightens, a soft ring
    const s1 = smooth(0, APPROACH, u), f = s1 * (1 - smooth(APPROACH, UNFOLD, u)); LOOK.focusA = f; if (f <= .005) return;
    const col = clusterColour(c), r = c.sz;
    glow(x, y, r * (3.2 - .9 * s1), col, .3 * f);
    g.strokeStyle = col; g.globalAlpha = .55 * f; g.lineWidth = 1.5 * S;
    g.beginPath(); g.arc(x, y, r + (18 - 6 * s1) * S, 0, 6.2832); g.stroke(); g.globalAlpha = 1;
  }
  function rrect(x, y, w, h, r) { g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function drawCard(c, k, a, labelA) {               // its label becomes a card while you approach: the same words in the same place,
    LOOK.cardA = a;                                  // with a panel fading in behind them (nothing moves, nothing is duplicated)
    const textA = Math.max(a, LOOK.labelShown ? labelA : 0);
    if (textA <= .01) { LOOK.card = null; return; }
    const L = labelGeom(c, k, true), b = L.box, px = b.x - 10, py = b.y - 8, pw = b.w + 20, ph = b.h + 14;
    if (a > .005) { g.save(); g.globalAlpha = a; g.fillStyle = "rgba(12,16,34,.78)"; g.strokeStyle = "rgba(255,255,255,.16)"; g.lineWidth = 1;
      g.beginPath(); rrect(px, py, pw, ph, 10); g.fill(); g.stroke(); g.restore(); }
    g.textBaseline = "top"; labelText(L, textA, a);
    LOOK.card = {x: px, y: py, w: pw, h: ph, name: c.name, second: L.t2};
  }
  function drawCluster(c, x, y, a, S, hot, zu, busy) {
    const im = imagesOn && !hot ? clusterImage(c, S, zu, busy) : null;
    if (im) { g.globalAlpha = a; g.drawImage(im.cnv, x - im.w / 2, y - im.w / 2, im.w, im.w); g.globalAlpha = 1; }   // placed at its exact size
    else paintCluster(c, x, y, a, S, hot, ndOf(c, zu));
    if (hot || (focusedCluster() === c && !entOn)) { g.strokeStyle = "rgba(255,255,255,.9)"; g.globalAlpha = a; g.lineWidth = 2 * S; g.beginPath(); g.arc(x, y, c.sz + 14 * S, 0, 6.2832); g.stroke(); g.globalAlpha = 1; }
  }
  function paintCluster(c, x, y, a, S, hot, nd) {
    const col = clusterColour(c), r = c.sz;
    glow(x, y, r * 2.8, col, .32 * a * (hot ? 1.4 : 1));
    g.globalAlpha = .16 * a; g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill(); g.globalAlpha = 1;
    const seg = [[3, "#d4fbef", 1], [2, MINT, .85], [1, MINT, .5], [0, MINT, .22], [4, "#ffffff", .14]];     // match quarters: 75-100 ... none
    let s0 = -Math.PI / 2; g.lineWidth = 4 * S; g.lineCap = "round";
    for (const [b, cc, al] of seg) { const f = c.q[b] / c.n; if (!f) continue; g.strokeStyle = cc; g.globalAlpha = al * a;
      g.beginPath(); g.arc(x, y, r + 7 * S, s0 + .05, s0 + f * 6.2832 - .05); g.stroke(); s0 += f * 6.2832; }
    g.globalAlpha = 1; g.lineCap = "butt";
    const bk = [new Path2D(), new Path2D(), new Path2D(), new Path2D()], pastP = new Path2D();   // its stars, batched by brightness
    for (let i = 0; i < nd; i++) { const j = c.members[i], p = c.pos.get(j.key), m = j._m || 0, rr = (1.1 + 1.6 * m) * S, path = j._past ? pastP : bk[Math.min(3, Math.floor(m * 4))];
      path.moveTo(x + p.ix + rr, y + p.iy); path.arc(x + p.ix, y + p.iy, rr, 0, 6.2832); }
    g.fillStyle = "#ffffff"; bk.forEach((path, b) => { g.globalAlpha = (.35 + .6 * (b + .5) / 4) * a; g.fill(path); });
    g.fillStyle = PAST; g.globalAlpha = .45 * a; g.fill(pastP); g.globalAlpha = 1;
    const fpx = Math.round(Math.max(12, Math.min(22, c.sz * .32 / S)));
    text(c.n, `700 ${fpx}px "Space Grotesk", sans-serif`, "#f3f5fb", fpx, x, y, "center", "middle", a, S);
    if (c.soon) { dot(x + r * .78, y - r * .78, 7 * S, "#ff5a4e", a); text(c.soon, `700 9px "Space Grotesk", sans-serif`, "#fff", 9, x + r * .78, y - r * .78 + .5 * S, "center", "middle", a, S); }
    g.globalAlpha = 1;
  }
  function bez(c, p, t) {                           // a star's curved path from inside its cluster to its constellation place
    const sx = c.x + p.ix, sy = c.y + p.iy, ex = c.x + p.lx, ey = c.y + p.ly, mx = (sx + ex) / 2, my = (sy + ey) / 2, dx = ex - sx, dy = ey - sy;
    const cx = mx - dy * .32 * p.side, cy = my + dx * .32 * p.side, q = 1 - t;
    return [q * q * sx + 2 * q * t * cx + t * t * ex, q * q * sy + 2 * q * t * cy + t * t * ey];
  }
  const starP = (p, u) => E.inOut(clamp((clamp((u - APPROACH) / (UNFOLD - APPROACH)) - p.order * .3) / .7));   // P1.1: only after the approach
  function lookStars() {                             // P1.1 checks: how far the chosen constellation's stars have left its disc (0 = inside)
    if (!nav.F) return {spread: 0, outside: 0}; const c = nav.F, u = DEPTH.t; let sum = 0, out = 0, n = 0;
    for (const j of c.members) { const p = c.pos.get(j.key), t = starP(p, u); sum += t; n++;
      const [x, y] = bez(c, p, t); if (Math.hypot(x - c.x, y - c.y) > c.sz * 1.02) out++; }
    return {spread: n ? sum / n : 0, outside: out};
  }
  function drawConstellation(c, u, S) {
    const ringA = smooth(UNFOLD, 1, u), col = clusterColour(c), f = DEPTH.f, sel = nav.S && nav.F === c ? nav.S : null;
    if (ringA > 0) {                                // its own Radar: you at the centre, rings for 75 / 50 / 25 / 0 %
      g.strokeStyle = `rgba(255,255,255,${.1 * ringA})`; g.lineWidth = S;
      [.25, .5, .75, 1].forEach(q => { g.beginPath(); g.arc(c.x, c.y, RL * (.16 + .84 * q), 0, 6.2832); g.stroke(); });
      g.setLineDash([6 * S, 6 * S]); g.beginPath(); g.arc(c.x, c.y, RL * 1.04, 0, 6.2832); g.stroke(); g.setLineDash([]);

      const top = topSpace() - 4, kk = cam();
      ["75%", "50%", "25%", "0%"].forEach((t, i) => { const yy = c.y - RL * (.16 + .84 * (i + 1) / 4) - 4 * S; if (toScreen(c.x, yy, kk)[1] - 12 > top) text(t, `600 11px "Space Grotesk", sans-serif`, "rgb(122,130,150)", 11, c.x, yy, "center", "bottom", ringA, S); });
      glow(c.x, c.y, 40 * S, MINT, .45 * ringA); dot(c.x, c.y, 4.5 * S, MINT, ringA);
    }
    for (const j of c.members) {
      const p = c.pos.get(j.key), t = starP(p, u); if (t <= 0) continue;
      const [x, y] = bez(c, p, t), m = j._m || 0, r = (2.4 + 4.4 * m) * S, jc = j.source ? colOf(j) : col;
      let a = .45 + .55 * m; if (sel && sel !== j) a *= 1 - .62 * f;
      const hv = j === hoverStar ? 1.7 : 1;
      glow(x, y, r * 3.6 * (hv > 1 ? 1.3 : 1), jc, (.22 + .38 * m) * a * clamp(t * 3) * hv); dot(x, y, r, jc, a * clamp(t * 3));
      if (j._m == null) { g.strokeStyle = `rgba(255,255,255,${.35 * a})`; g.lineWidth = S; g.setLineDash([2 * S, 2 * S]); g.beginPath(); g.arc(x, y, r + 3 * S, 0, 6.2832); g.stroke(); g.setLineDash([]); }
      if (j._m != null && j._m >= opts.threshold && !j._past) { g.strokeStyle = `rgba(103,216,198,${.75 * a})`; g.lineWidth = 1.5 * S; g.beginPath(); g.arc(x, y, r + 5 * S, 0, 6.2832); g.stroke(); }
      if (sel === j) {
        dot(x, y, r * 1.25, jc, f); g.strokeStyle = `rgba(255,255,255,${f})`; g.lineWidth = 2 * S; g.beginPath(); g.arc(x, y, r + 8 * S, 0, 6.2832); g.stroke();
        const rp = (now() - rippleAt) / 650;
        if (rp < 1 && glides()) { g.strokeStyle = `rgba(255,255,255,${.5 * (1 - rp)})`; g.lineWidth = 1.5 * S; g.beginPath(); g.arc(x, y, r + (8 + 50 * E.out(rp)) * S, 0, 6.2832); g.stroke(); kick(); }
      }
    }
  }
  // constellation labels: outside each one, away from you, only where they fit (the rest show on focus or hover)
  function labelGeom(c, k, rich) {                  // where a constellation's label goes: outside it, away from you
    const [x, y] = toScreen(c.x, c.y, k), r = c.sz * k.s, ang = Math.atan2(c.y, c.x), dx = Math.cos(ang), dy = Math.sin(ang);
    const t1 = short(c.name, 34), t2 = secondLine(c), tj = c.rank[0], t3 = rich && tj ? `Top: ${short(tj.title, 26)}${tj._m != null ? " · " + pctR(tj._m) + "%" : ""}` : "";
    const f1 = `600 ${narrow ? 12 : 13}px "Space Grotesk", sans-serif`, f2 = `500 ${narrow ? 10.5 : 11.5}px "Space Grotesk", sans-serif`, w1 = tw(f1, t1);
    const bh = t3 ? 47 : 32, w = Math.max(w1, tw(f2, t2), t3 ? tw(f2, t3) : 0), gap = r + 16, side = Math.abs(dx) > .45 ? (dx > 0 ? "left" : "right") : "center";
    const axp = x + dx * gap, ayp = y + dy * gap - (Math.abs(dy) > .6 ? (dy > 0 ? 0 : bh) : bh / 2);
    const bx = side === "left" ? axp : side === "right" ? axp - w : axp - w / 2, box = {x: bx, y: ayp, w, h: bh};
    const tx = side === "left" ? box.x : side === "right" ? box.x + w : axp;
    return {t1, t2, t3, f1, f2, box, side, tx};
  }
  function labelText(L, a, a3) {
    text(L.t1, L.f1, "#eef1f8", narrow ? 12 : 13, L.tx, L.box.y, L.side, "top", a);
    text(L.t2, L.f2, "#aab2c5", narrow ? 10.5 : 11.5, L.tx, L.box.y + 16, L.side, "top", a);
    if (L.t3) text(L.t3, L.f2, MINT, narrow ? 10.5 : 11.5, L.tx, L.box.y + 31, L.side, "top", a3 == null ? a : a3);
  }
  function drawLabels(k, a, zu) {
    if (a <= .01) return;
    const boxes = [], cs = clusters.slice().sort((p, q) => q.n - p.n), rich = zu >= 1.25, TOP = topSpace(), BOT = botSpace();
    g.textBaseline = "top";
    for (const c of cs) {
      const L = labelGeom(c, k, rich), box = L.box;
      const hitL = boxes.some(b => !(box.x > b.x + b.w + 8 || box.x + box.w < b.x - 8 || box.y > b.y + b.h + 2 || box.y + box.h < b.y - 2));
      const hitC = clusters.some(o => { if (o === c) return false; const [ox2, oy2] = toScreen(o.x, o.y, k), orr = o.sz * k.s + 8;
        return ox2 + orr > box.x && ox2 - orr < box.x + box.w && oy2 + orr > box.y && oy2 - orr < box.y + box.h; });
      const fits = !(hitL || hitC || box.x < 8 || box.x + box.w > W - 8 || box.y < TOP - 10 || box.y + box.h > H - BOT + 6);
      if (c === nav.F) LOOK.labelShown = fits && DEPTH.t <= .001 ? true : DEPTH.t <= .001 ? false : LOOK.labelShown;
      if (!fits) continue;
      boxes.push(box); labelsDrawn++;
      if (c === nav.F && DEPTH.t > .001) continue;     // P1.1: from the first step of the approach, its card draws these same words
      labelText(L, a);
    }
  }
  // job labels, by zoom: the strongest few at first; closer in, every title that fits; closer still, match and deadline too
  function drawStarLabels(c, k, a) {
    if (a <= .01) return;
    const zf = k.s / conScale(), many = zf >= 1.18, rich = zf >= 1.6, boxes = [], TOP = topSpace(), BOT = botSpace();
    let list = selJob ? [] : many ? c.rank : c.rank.slice(0, narrow ? 2 : 4);
    if (hoverStar && hoverStar !== selJob) list = [hoverStar, ...list.filter(j => j !== hoverStar)];
    const maxX = mode === "star" && !narrow ? W - 420 : W - 8;
    g.textAlign = "left"; g.textBaseline = "middle"; g.globalAlpha = a;
    for (const j of list) {
      const [x, y] = toScreen(...starXY(c, j), k); if (x < -40 || x > W || y < 0 || y > H) continue;
      const t = short(j.title, 28), t2 = rich || j === hoverStar ? `${j._m == null ? "—" : pctR(j._m) + "%"} · ${J.daysText(j)}` : "";
      const w1 = tw(`600 12px "Space Grotesk", sans-serif`, t), w2 = t2 ? tw(`500 11px "Space Grotesk", sans-serif`, t2) : 0;
      const b = {x: x + 14, y: y - 9, w: Math.max(w1, w2), h: t2 ? 32 : 18};
      if (b.x + b.w > maxX || b.y < TOP - 6 || b.y + b.h > H - BOT || boxes.some(o => !(b.x > o.x + o.w + 6 || b.x + b.w < o.x - 6 || b.y > o.y + o.h || b.y + b.h < o.y))) continue;
      boxes.push(b); labelsDrawn++;
      text(t, `600 12px "Space Grotesk", sans-serif`, "#dfe4ee", 12, b.x, y, "left", "middle", a);
      if (t2) text(t2, `500 11px "Space Grotesk", sans-serif`, "#aab2c5", 11, b.x, y + 15, "left", "middle", a);
    }
    g.globalAlpha = 1;
  }
  const short = (s, n = 22) => s.length > n ? s.slice(0, n - 1) + "…" : s;
  const widths = new Map(), sprTxt = new Map();
  function textSprite(text, font, col, px) {        // a text drawn once into a small image, reused every frame
    const key = font + "|" + col + "|" + text; let s = sprTxt.get(key); if (s) return s;
    g.font = font; const w = Math.ceil(g.measureText(text).width) + 4, h = Math.ceil(px * 1.5) + 4, sc = DPR, c = document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(w * sc)); c.height = Math.ceil(h * sc);
    const x = c.getContext("2d"); x.scale(sc, sc); x.font = font; x.fillStyle = col; x.textBaseline = "middle"; x.fillText(text, 2, h / 2);
    s = {c, w, h, px}; if (sprTxt.size > 3000) sprTxt.clear(); sprTxt.set(key, s); return s;
  }
  // draw text at (x, y) like fillText with textAlign/textBaseline; k: world units per screen pixel (1 on screen)
  function text(t, font, col, px, x, y, align, base, a, k = 1) {
    if (a <= .003) return; const s = textSprite(String(t), font, col, px), w = s.w * k, h = s.h * k;
    const dx = align === "center" ? -w / 2 : align === "right" ? -w + 2 * k : -2 * k;
    const dy = base === "top" ? -(h / 2 - s.px * k / 2) : base === "bottom" ? -(h / 2 + s.px * k / 2) : -h / 2;
    g.globalAlpha = a; g.drawImage(s.c, x + dx, y + dy, w, h); g.globalAlpha = 1;
  }
  function tw(font, text) { const k = font + "|" + text; let w = widths.get(k); if (w == null) { g.font = font; w = g.measureText(text).width; if (widths.size > 4000) widths.clear(); widths.set(k, w); } return w; }
  const range = c => c.lo == null ? "" : `${pctR(c.lo)}–${pctR(c.hi)}%`;
  function secondLine(c) {
    const bits = [];
    if (c.lens === "department" && c.emp && !c.notListed && !/^Other /.test(c.name)) bits.push(C.empShort(c.emp));
    if (c.pooled) bits.push(`${c.pooled.length} departments`);
    if (range(c)) bits.push(range(c)); if (c.prio) bits.push(`${c.prio} at ${pctR(opts.threshold)}%+`);
    return bits.join(" · ");
  }
  const pooledText = c => c.pooled ? c.pooled.map(p => `${p.name} (${p.n})`).join(", ") : "";

  // ================================================================ navigation: taps, buttons, keys and search glide along the same depth
  function openCluster(c) {                         // A, and E when another constellation is open: fold it, then go into this one
    hidePreview(); hideChooser(); hideResults(); closeJob(); interrupt();
    if (nav.F && nav.F !== c && nav.Z > zA()) { nav.S = null; nav.sA = nav.sB = null; glideTo(zA() - .01, 320, {next: () => goInto(c, null, 650, .45)}); return; }
    goInto(c, null, 750);
  }
  function goInto(c, j, ms, amp = .22) {
    const [x, y] = toScreen(c.x, c.y); anchor(x, y); nav.F = c; nav.S = j || null; fxHook("pulse", amp, ms + 150, 1);
    nav.zA = Math.max(Z0(), Math.min(nav.Z, Z1() - .2)); nav.sA = nav.sB = null;
    nav.gesture = {kind: "tap", level: 1}; nav.lastInput = now();
    glideTo(j ? Zs1() : Math.max(Z1(), Math.min(nav.Z, Zs0())), ms, {then: j ? openJob : null});
  }
  function closeCluster() {                         // D: the stars fold back and the camera retreats to the whole universe
    if (!nav.F) return;
    closeJob(); interrupt(); hover = null; hoverStar = null; fxHook("pulse", .2, 800, -1);
    glideTo(LN(uniCam.s), 700, {pull: {x: uniCam.x, y: uniCam.y}});
  }
  function focusStar(j) {                           // B: a tapped job glides into focus and its details open
    if (!nav.F || !nav.F.pos.has(j.key)) return; hideChooser(); hideResults(); interrupt();
    if (panelOpen && nav.S !== j) closeJob();
    const [x, y] = toScreen(...starXY(nav.F, j)); anchor(x, y); nav.S = j; hoverStar = null;
    nav.sA = Math.min(Math.max(Zs0(), nav.Z), Zs1() - .12); nav.sB = null;
    nav.gesture = {kind: "tap", level: 2}; nav.lastInput = now();
    if (nav.Z >= Zs1() - 1e-3) { glideTo(nav.Z, 1, {then: openJob}); return; }
    glideTo(Zs1(), 450, {then: openJob});
  }
  function unfocusStar() {                          // C
    if (!nav.S) return; closeJob(); interrupt(); glideTo(Z1(), 360);
  }
  function openJob() { if (!nav.S || panelOpen) return; panelOpen = true; selJob = nav.S; rippleAt = now(); openPanel(nav.S); levelState(); announce(nav.S.title); kick(); }
  function closeJob() { if (!panelOpen) return; panelOpen = false; selJob = null; closePanel(); levelState(); }
  function back() { if (nav.S || panelOpen) unfocusStar(); else if (nav.F) closeCluster(); }
  function neighbour(dir) { if (!cur || clusters.length < 2) return; const n = dir < 0 ? cur.prev : cur.next; if (n && n !== cur) openCluster(n); }
  // a long trip (the map, a far constellation), when the motion setting allows it: pull back a little, cross the universe and
  // arrive. It rides the same depth, so the constellation unfolds as you arrive, and any touch stops it where it is.
  function flyTo(c, ms = 1500) {
    if (!c) return; hidePreview(); hideChooser(); hideResults();
    if (nav.F === c && nav.Z >= Z1() - 1e-3) { if (nav.S) unfocusStar(); return; }
    if (!glides() || !(MOTION.flights && MOTION.flights())) { openCluster(c); return; }
    closeJob(); interrupt();
    if (nav.F && nav.Z > zA()) { nav.S = null; nav.sA = nav.sB = null; glideTo(zA() - .01, 320, {next: () => flyTo(c, ms)}); return; }
    nav.F = c; nav.S = null; nav.sA = nav.sB = null; nav.zA = Math.max(Z0(), Math.min(nav.Z, Z1() - .2)); nav.gesture = {kind: "tap", level: 1}; nav.lastInput = now();
    const b = conCam(c);
    const dz = Z1() - nav.Z;                         // V2's pull-back, deep enough that the view really widens first
    ms *= deeper(nav.Z, Z1());                       // P1.1: trips last longer by the share of the deeper approach they cross
    const extra = D_IN - LN(2.4);                    // P1.1: the deeper approach is added to the hump too, so the trip pulls back as before
    nav.flight = {ax: camNow.x, ay: camNow.y, az: nav.Z, bx: b.x, by: b.y, bz: Z1(), t0: now(), ms, hump: LN(1.35) + Math.max(0, dz - extra) / Math.PI * .6 + extra / Math.PI};
    fxHook("pulse", 1, ms, 1); announce(`Travelling to ${c.name}: ${c.n} jobs`); afterMove(); kick();
  }
  function lookAt(x, y) {                           // the map: glide over to a spot in the universe
    closeJob(); interrupt();
    if (nav.F && nav.Z > Z0()) { closeCluster(); return; }
    const [cx, cy] = clampPan(x, y); glideTo(nav.Z, 700, {pan: {x: cx, y: cy}});
  }

  // ================================================================ chrome: header, chips, details, preview, chooser, hits
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v); }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
    return n;
  }
  function announce(t) { $("live").textContent = t; }
  let tipT = 0;
  function showTip(t) { const e = $("tip"); e.textContent = t; e.classList.add("on"); clearTimeout(tipT); tipT = setTimeout(() => e.classList.remove("on"), 2200); announce(t); }
  const lensWord = () => ({department: "department", employer: "employer", match: "match strength", deadline: "deadline"})[opts.lens];
  function updateChrome() {
    if (mode === "universe" || !cur) {
      $("title").textContent = "Job universe";
      $("sub").textContent = !view.length ? "No jobs to show with this filter." : clusters.length === 1 ? `${view.length} jobs: few enough to show as one constellation.`
        : narrow ? `${view.length} jobs · ${clusters.length} constellations by ${lensWord()}`
        : `${view.length} jobs in ${clusters.length} constellations, grouped by ${lensWord()}.`;
      $("crumb").hidden = true; togglePool(false);
      $("hint").textContent = narrow ? "Pinch, or tap a constellation" : coarse ? "Pinch to zoom · drag to pan · tap a constellation" : "Scroll to zoom toward the pointer · drag to pan · click a constellation";
    } else {
      const c = cur, emp = c.emp ? C.empName(c.emp) : "", typical = c.med == null ? "" : ` (typical ${pctR(c.med)}%)`;
      $("title").textContent = c.name;
      const extra = [c.prio ? `${c.prio} at ${pctR(opts.threshold)}%+` : "", c.soon ? `${c.soon} closing within 3 days` : "",
        c.pooled ? `from ${c.pooled.length} departments` : "", c.split ? `split by ${c.split}` : ""].filter(Boolean);
      $("sub").textContent = narrow ? [`${c.n} jobs`, ...extra].join(" · ")
        : [[emp && c.lens === "department" && !c.notListed && !c.pooled ? emp : "", `${c.n} jobs`, ""].filter(Boolean).join(" · "), ...extra].join(" · ");
      $("crumb").hidden = false; $("prevName").textContent = short(c.prev.name); $("nextName").textContent = short(c.next.name);
      $("prev").hidden = $("next").hidden = clusters.length < 2;
      const pb = $("poolBtn"); pb.hidden = !c.pooled; pb.textContent = c.pooled ? `${c.pooled.length} departments` : "";
      pb.setAttribute("aria-label", c.pooled ? `Show the ${c.pooled.length} departments in this constellation` : "");
      if (!c.pooled) togglePool(false); else if (!$("pool").hidden) togglePool(true);
      $("prev").setAttribute("aria-label", `Previous constellation: ${c.prev.name}`); $("next").setAttribute("aria-label", `Next constellation: ${c.next.name}`);
      $("hint").textContent = mode === "star" ? (coarse ? "Tap ✕ or pinch out to return" : "Esc, ✕ or scroll out to return")
        : narrow ? "Tap a star · pinch out to return" : coarse ? "Tap or pinch in on a star · pinch out to return" : "Scroll in on a star · scroll out to return · [ ] neighbours";
    }
    document.body.classList.toggle("inside", mode !== "universe" && !!cur);
    placeBar();
  }
  function togglePool(on) {                         // the departments pooled into an "Other ..." constellation, with their counts
    const box = $("pool"), pb = $("poolBtn");
    if (on && cur && cur.pooled) {
      box.replaceChildren(el("h2", {}, `${cur.name}: ${cur.pooled.length} departments`), el("ul", {}, cur.pooled.map(p => el("li", {}, p.name, el("b", {}, p.n)))));
      box.style.top = Math.ceil($("crumb").getBoundingClientRect().bottom + 8) + "px";
    }
    box.hidden = !(on && cur && cur.pooled); pb.setAttribute("aria-expanded", String(!box.hidden));
  }
  function updateCounts() {
    const sv = savedKeys();
    $("nAll").textContent = all.length;
    $("nTop").textContent = all.filter(j => j._m != null && j._m >= opts.threshold).length;
    $("nSoon").textContent = all.filter(j => !j._past && j._d != null && j._d <= 3).length;
    $("nSaved").textContent = all.filter(j => sv.has(j.key)).length;
    for (const b of $("chips").children) b.setAttribute("aria-pressed", String(b.dataset.chip === opts.chip));
    $("lens").value = opts.lens; $("thr").value = Math.round(opts.threshold * 100); $("thrVal").textContent = Math.round(opts.threshold * 100) + "%";
  }
  const ESS = [["met", "✓", "met", "#74d7a6"], ["partial", "◐", "partly met", "#f2c16d"], ["unclear", "?", "unclear", "#98bff4"], ["no_evidence", "◌", "no evidence", "#a3b0bc"], ["unmet", "×", "unmet", "#f4a090"]];
  function openPanel(j) {
    const p = $("panel"), e = j.essential || {}, band = j._past ? ["Closed", PAST] : j._band ? [j._band.label, `var(--u-${j._band.id})`] : ["Date unknown", "#7a8296"];
    p.replaceChildren(...[el("button", {class: "x", type: "button", "aria-label": "Close details", onclick: () => unfocusStar()}, "×"),
      el("div", {class: "from", style: `--c:${C.empColour(j.source)}`}, el("i"), J.srcName(j.source) + (j.department ? " · " + j.department : "")),
      el("h3", {}, j.title),
      null,
      el("div", {class: "chips2"}, ESS.filter(x => e[x[0]]).map(([k, s, t, c]) => el("span", {class: "ess", style: `--c:${c}`}, `${s} ${e[k]} ${t}`))),
      el("dl", {class: "facts"},
        el("div", {}, el("dt", {}, "Closes"), el("dd", {}, J.closesText(j))),
        el("div", {}, el("dt", {}, "Deadline"), el("dd", {}, el("span", {class: "band", style: `--c:${band[1]}`}, band[0]), J.daysText(j))),
        j.closing_text && j.closing_date && j.closing_text !== j.closing_date ? el("div", {}, el("dt", {}, "Posting says"), el("dd", {}, j.closing_text)) : null,
        j.location ? el("div", {}, el("dt", {}, "Location"), el("dd", {}, j.location)) : null,
        el("div", {}, el("dt", {}, "Department"), el("dd", {}, j.department || "Not listed in the posting"))),
      j.tier_text ? el("p", {class: "tier"}, el("b", {}, "Matcher's fit: " + j.tier_text + ". "), j.tier_reason || "") : null,
      savedKeys().has(j.key) ? el("p", {class: "saved-note"}, "★ Saved in the job list") : null,
      el("div", {class: "acts"}, j.url ? el("a", {class: "pill primary", href: j.url, target: "_blank", rel: "noopener noreferrer"}, "Open the posting ↗") : null,
        el("a", {class: "pill", href: "list.html#" + encodeURIComponent(j.key)}, "Full posting"))].filter(Boolean));
    p.classList.add("on");
    setTimeout(() => { if (selJob === j) p.focus({preventScroll: true}); }, 60);
  }
  function closePanel() { const p = $("panel"); p.classList.remove("on"); p.replaceChildren(); }

  const focusedCluster = () => { const b = document.activeElement; return b && b.dataset && b.dataset.cl ? clusters.find(c => c.id === b.dataset.cl) : null; };
  function clusterLabel(c) {
    return [c.name, c.emp && !c.pooled && !c.notListed && c.lens === "department" ? C.empName(c.emp) : "", `${c.n} jobs`,
      "",
      c.prio ? `${c.prio} at ${pctR(opts.threshold)}% or more` : "", c.soon ? `${c.soon} closing within 3 days` : "",
      c.pooled ? `departments: ${pooledText(c)}` : "", c.split ? `split by ${c.split}` : ""].filter(Boolean).join(", ");
  }
  function placeHits() {
    const box = $("hits"); box.replaceChildren();
    const k = cam();
    if (mode === "universe") { box.setAttribute("aria-label", "Constellations");
      clusters.slice().sort((p, q) => Math.atan2(p.y, p.x) - Math.atan2(q.y, q.x)).forEach(c => { const [x, y] = toScreen(c.x, c.y, k);
        box.append(el("button", {type: "button", "data-cl": c.id, "aria-label": clusterLabel(c), style: `transform:translate(${x}px,${y}px)`,
          onclick: () => openCluster(c), onfocus: () => { showPreview(c); kick(); }, onblur: () => { hidePreview(); kick(); }})); });
    } else if (cur) { box.setAttribute("aria-label", `Jobs in ${cur.name}`);
      cur.rank.forEach(j => { const [x, y] = toScreen(...starXY(cur, j), k);
        box.append(el("button", {type: "button", "data-j": j.key, "aria-label": `${j.title}, ${J.pctText(j._m)}, ${J.daysText(j)}`,
          style: `transform:translate(${x}px,${y}px)`, onclick: () => focusStar(j)})); });
    }
  }
  let restTimer;
  function afterMove() { $("hits").replaceChildren(); clearTimeout(restTimer); restTimer = setTimeout(function wait() { if (moving() || navBusy() || entOn) { restTimer = setTimeout(wait, 80); return; } placeHits(); }, 100); }
  function showPreview(c) {
    const pv = $("preview"), k = cam(), [x, y] = toScreen(c.x, c.y, k), r = c.sz * k.s;
    pv.replaceChildren(el("b", {}, c.name), [c.emp ? C.empName(c.emp) : "", `${c.n} jobs`].filter(Boolean).join(" · "), el("br"),
      
      c.prio ? el("span", {class: "k"}, `${c.prio} at ${pctR(opts.threshold)}%+ `) : "", c.soon ? `· ${c.soon} closing within 3 days` : "",
      c.pooled ? el("div", {class: "pool"}, "Departments: " + pooledText(c)) : null,
      el("ol", {}, ...c.rank.slice(0, 3).map(j => el("li", {}, `${j.title}${j._m != null ? " · " + pctR(j._m) + "%" : ""}`))));
    pv.hidden = false; pv.style.left = clamp(x + r + 16, 16, W - 296) + "px"; pv.style.top = clamp(y - 40, 16, H - 240) + "px";
  }
  function hidePreview() { $("preview").hidden = true; }
  function hideChooser() { $("chooser").hidden = true; }
  function showChooser(list, x, y) {                // where stars overlap, a short list keeps every job reachable
    const ch = $("chooser");
    ch.replaceChildren(el("p", {}, `${list.length} jobs here`), ...list.map(j => el("button", {type: "button", onclick: () => focusStar(j)}, j.title,
      el("span", {}, `${j._m == null ? "—" : pctR(j._m) + "%"} · ${J.daysText(j)}`))));
    ch.hidden = false; ch.style.left = clamp(x - 145, 16, W - 306) + "px"; ch.style.top = clamp(y + 14, 16, H - 340) + "px"; ch.querySelector("button").focus();
  }

  // ================================================================ search: every job, whichever constellation it is in
  let results = [], resIdx = -1;
  function hideResults() { $("results").hidden = true; $("q").setAttribute("aria-expanded", "false"); resIdx = -1; }
  function search(q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) { hideResults(); return; }
    const hay = j => (j._hay ||= [j.title, j.company, j.department || "", J.srcName(j.source), j.location || "", j.search || ""].join(" ").toLowerCase());
    results = all.filter(j => words.every(w => hay(j).includes(w))).sort((a, b) => ((b._m ?? -1) - (a._m ?? -1)) || (a.title < b.title ? -1 : 1));
    const box = $("results"); resIdx = -1;
    box.replaceChildren(...(results.length ? results.slice(0, 8).map((j, i) => el("button", {type: "button", role: "option", id: "res" + i, "aria-selected": "false",
      onclick: () => go(j)}, j.title, el("span", {}, `${J.srcName(j.source)}${j.department ? " · " + j.department : ""} · ${j._m == null ? "—" : pctR(j._m) + "%"} · ${J.daysText(j)}`)))
      : [el("p", {}, "No job matches this search.")]), results.length > 8 ? el("p", {}, `${results.length - 8} more: add a word to narrow the search.`) : null);
    box.hidden = false; $("q").setAttribute("aria-expanded", "true");
  }
  function go(j) {                                   // travel to a job: its constellation, then the job itself
    hideResults(); $("q").blur();
    if (!view.includes(j)) { opts.chip = "all"; remember(); rebuild(); }
    const c = clusters.find(c => c.pos.has(j.key)); if (!c) return;
    if (nav.F === c && nav.Z >= Z1() - 1e-3) { focusStar(j); return; }
    closeJob(); interrupt();
    if (nav.F && nav.F !== c && nav.Z > zA()) { nav.S = null; nav.sA = nav.sB = null; glideTo(zA() - .01, 320, {next: () => goInto(c, j, 900)}); return; }
    goInto(c, j, 1000);
  }

  // ================================================================ data, lenses and filters
  const target = () => narrow ? 10 : W < 1100 ? 16 : 22;
  function filtered() {
    const sv = opts.chip === "saved" ? savedKeys() : null;
    return all.filter(j => opts.chip === "all" || (opts.chip === "top" && j._m != null && j._m >= opts.threshold)
      || (opts.chip === "soon" && !j._past && j._d != null && j._d <= 3) || (opts.chip === "saved" && sv.has(j.key)));
  }
  function rebuild(keep) {                          // regroup with the current lens and filter; the same jobs always land in the same places
    const openId = keep && nav.F && nav.Z > Z0() ? nav.F.id : null, selKey = keep && nav.S ? nav.S.key : null, wasOpen = panelOpen;
    view = filtered(); widths.clear(); sprTxt.clear(); clearImages();
    clusters = C.layout(C.build(view, {lens: opts.lens, threshold: opts.threshold, target: view.length <= 100 ? Math.min(target(), 10) : target() + Math.floor(view.length / 300)}), stretch());
    uniCam = fitUniverse(); hideChooser(); hidePreview();
    if (panelOpen) { panelOpen = false; selJob = null; closePanel(); }
    nav.glide = null; lastGlide = null; nav.vz = nav.vx = nav.vy = 0; nav.zA = nav.sA = nav.sB = null;
    nav.F = openId ? clusters.find(c => c.id === openId) || null : null;
    nav.S = nav.F && selKey && nav.F.pos.has(selKey) ? byKey.get(selKey) : null;
    if (nav.F) { nav.Z = nav.Zt = nav.Zraw = nav.S ? Zs1() : Z1(); const s = Math.exp(logScale(nav.Z)); place(nav.S ? starCam(nav.F, nav.S, s) : conCam(nav.F, s)); }
    else { nav.Z = nav.Zt = nav.Zraw = LN(uniCam.s); place(uniCam); }
    levelState(); arrived = nav.F; if (nav.S && wasOpen) openJob();
    updateCounts(); updateChrome(); afterMove(); kick();
  }
  function checkDate() {                            // as time passes, deadlines move on (the same rule as Radar and Horizon)
    if (!all.length) return;
    const sig = J.update(all, data && data.closing_zone);
    if (sig === stateSig) return;
    stateSig = sig; rebuild(true);
  }

  // ================================================================ input
  const stage = $("stage"), coarse = matchMedia("(pointer: coarse)").matches;
  let downAt = null, drag = null, pinch = null;
  const ptrs = new Map();
  // R0: the fingers the page tracks must always match the fingers really on the screen. A finger whose lift the page never
  // hears (Safari taking a gesture over, a lift outside the canvas, switching apps, a notification) used to stay tracked for
  // good: pinches then zoomed the wrong way and the camera never settled until a reload. Now the browser's own list of
  // touches is the truth (TouchEvent.touches), and lost capture, a hidden page or lost focus forget every tracked finger.
  const TS = {touches: -1, lastPtr: 0, cancelled: 0, lost: 0, last: "-"};       // also shown by View -> Touch diagnostics
  const isTouch = p => p.type === "touch" || p.type === "pen";
  function dropPtr(id, why) {                       // forget one finger the browser no longer has; never a tap, never momentum
    if (!ptrs.has(id)) return;
    ptrs.delete(id); nav.touches = ptrs.size; nav.lastInput = now(); TS.lost++; TS.last = "lost finger: " + why;
    if (pinch && ptrs.size < 2) { pinch = null; nav.vz = nav.vx = nav.vy = 0; nav.Zraw = nav.Zt = nav.Z; }
    if (drag && !ptrs.size) { drag = null; stage.style.cursor = "grab"; }
    if (ptrs.size < 2) downAt = null;
    kick();
  }
  function dropAll(why) { for (const id of [...ptrs.keys()]) dropPtr(id, why); }
  function reconcile(list) {                        // keep only tracked fingers that match a touch the browser still has
    const real = [...list], mine = [...ptrs.entries()].filter(([, p]) => isTouch(p));
    if (mine.length <= real.length) return;
    for (const [id, p] of mine) if (!real.some(t => Math.hypot(t.clientX - p.x, t.clientY - p.y) < 48)) dropPtr(id, "not on the screen");
    for (const [id] of [...ptrs.entries()].filter(([, p]) => isTouch(p)).slice(0, Math.max(0, ptrs.size - real.length))) dropPtr(id, "too many fingers");
  }
  let recT = 0;
  for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) document.addEventListener(type, e => {
    TS.touches = e.touches.length;
    if (type === "touchcancel") { TS.cancelled++; TS.last = "touch cancelled"; }
    clearTimeout(recT); const list = [...e.touches];
    if (type === "touchstart" || type === "touchmove") reconcile(list);
    else recT = setTimeout(() => reconcile(list), 80);   // after the matching pointerup, which the browser sends first
  }, {passive: true, capture: true});
  function touchWatch(t) {                          // the last safety net: a tracked finger that has gone silent with none on screen
    if (ptrs.size && TS.touches === 0 && t - TS.lastPtr > 1500 && [...ptrs.values()].every(isTouch)) dropAll("silent, none on screen");
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) dropAll("page hidden"); });
  addEventListener("blur", () => dropAll("window lost focus"));
  addEventListener("pagehide", () => dropAll("page hidden"));
  stage.addEventListener("lostpointercapture", e => { if (ptrs.has(e.pointerId) && e.pointerType !== "mouse") { TS.cancelled++; TS.last = "pointer capture lost"; endPtr(e, false); } });
  addEventListener("pointerup", e => { if (ptrs.has(e.pointerId)) endPtr(e, false); });          // lifted outside the canvas: no tap
  addEventListener("pointercancel", e => { if (ptrs.has(e.pointerId)) { TS.cancelled++; TS.last = "pointer cancelled"; endPtr(e, false); } });
  stage.addEventListener("pointerdown", e => {
    const fromEntrance = !!fxHook("skip");          // a touch during the entrance ends it; a pinch begun there carries on
    try { stage.setPointerCapture(e.pointerId); } catch (err) {}
    ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY, type: e.pointerType}); nav.touches = ptrs.size; TS.lastPtr = now(); TS.last = "finger down"; hideResults();
    interrupt(); kick();                            // a new touch stops any glide or drift at once
    if (ptrs.size === 2) { startPinch(); downAt = null; drag = null; return; }
    if (ptrs.size > 2) return;
    downAt = fromEntrance ? null : {x: e.clientX, y: e.clientY}; drag = null;   // the finger that skipped the entrance never taps
  });
  stage.addEventListener("pointermove", e => {
    const p = ptrs.get(e.pointerId);
    if (!p) { if (e.pointerType === "mouse") hoverMove(e); return; }
    TS.lastPtr = now();
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (pinch) { movePinch(); return; }
    if (!downAt) return;
    if (!drag && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 10) startDrag();
    if (drag) dragBy(dx, dy);
  });
  stage.addEventListener("pointerup", e => endPtr(e, true));
  stage.addEventListener("pointercancel", e => { if (ptrs.has(e.pointerId)) { TS.cancelled++; TS.last = "pointer cancelled"; } endPtr(e, false); });
  stage.addEventListener("pointerleave", e => { if (e.pointerType !== "mouse") return; hoverStar = null; if (hover) { hover = null; hidePreview(); } kick(); });
  function endPtr(e, up) {
    if (!ptrs.has(e.pointerId)) return;             // already ended (each lift is handled once)
    ptrs.delete(e.pointerId); nav.touches = ptrs.size; nav.lastInput = now(); TS.lastPtr = now(); if (up) TS.last = "finger up"; kick();
    if (pinch) { if (ptrs.size < 2) endPinch(); return; }
    if (drag) { endDrag(); return; }
    if (!up || !downAt) { downAt = null; return; }
    downAt = null;
    if (!$("chooser").hidden) { hideChooser(); return; }
    tap(e.clientX, e.clientY);
  }
  const MAX_PAN_V = 1500, MAX_ZOOM_V = 1.6;         // restrained momentum: at most about 300 px, or a 1.3x zoom, after letting go
  function capV(vx, vy) { const v = Math.hypot(vx, vy); return v > MAX_PAN_V ? [vx * MAX_PAN_V / v, vy * MAX_PAN_V / v] : [vx, vy]; }
  function startDrag() { drag = {samples: []}; hidePreview(); hideChooser(); touchGesture("drag"); anchor(downAt.x, downAt.y); nav.tau = reduced() ? 0 : 110; stage.style.cursor = "grabbing"; afterMove(); }
  function dragBy(dx, dy) { nav.wx -= dx / camNow.s; nav.wy -= dy / camNow.s; drag.samples.push({t: now(), dx, dy}); nav.lastInput = now(); kick(); }
  function endDrag() {                              // a flick drifts a little and slows gently
    const sm = drag.samples, last = sm.length ? sm[sm.length - 1].t : 0, rs = sm.filter(q => last - q.t < 100);   // the last 0.1 s of movement
    const span = rs.length > 1 ? Math.max(16, last - rs[0].t + 16) : 0;
    if (span && !reduced() && now() - last < 120) [nav.vx, nav.vy] = capV(rs.reduce((a, q) => a + q.dx, 0) / span * 1000, rs.reduce((a, q) => a + q.dy, 0) / span * 1000);
    drag = null; downAt = null; stage.style.cursor = "grab"; kick();
  }
  function mid() { const [a, b] = [...ptrs.values()]; return {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1}; }
  function startPinch() {
    hidePreview(); hideChooser(); touchGesture("pinch"); const m = mid(); anchor(m.x, m.y);
    nav.tau = reduced() ? 0 : 35;                     // a touch of smoothing: the fingers lead, the camera follows without lag you can feel
    nav.Zraw = nav.Zt = nav.Z;                        // a new pinch starts from where the camera really is, never from an old target
    pinch = {d0: m.d, z0: nav.Z, samples: [{t: now(), z: nav.Z, x: m.x, y: m.y}]}; afterMove();
  }
  function movePinch() {                            // fingers carry the world: the point between them stays between them
    if (ptrs.size < 2) return;
    const m = mid(); nav.mx = m.x; nav.my = m.y; nav.lastInput = now();
    const raw = pinch.z0 + LN(m.d / pinch.d0); choose(raw, m.x, m.y, "pinch", raw > nav.Zraw);
    nav.Zraw = raw; nav.Zt = band(raw);
    const t = now(); pinch.samples.push({t, z: raw, x: m.x, y: m.y}); while (pinch.samples.length > 2 && t - pinch.samples[0].t > 100) pinch.samples.shift();
    kick();
  }
  function endPinch() {                             // letting go keeps a little of the zoom and pan, slowing quickly
    const s = pinch.samples, a = s[0], b = s[s.length - 1], span = (b.t - a.t) / 1000;
    if (span > .016 && !reduced() && now() - b.t < 80) {
      nav.vz = clamp((b.z - a.z) / span, -MAX_ZOOM_V, MAX_ZOOM_V);
      [nav.vx, nav.vy] = capV((b.x - a.x) / span, (b.y - a.y) / span);
    }
    nav.Zraw = clamp(nav.Zraw, ZLO() - .5, zHi() + .5);
    pinch = null; downAt = null; nav.lastInput = now(); kick();
  }
  function hoverMove(e) {
    if (drag || pinch) return;
    let changed = false;
    if (mode === "universe") { const c = clusterAt(e.clientX, e.clientY); if (c !== hover) { hover = c; changed = true; if (c) showPreview(c); else hidePreview(); } stage.style.cursor = c ? "pointer" : "grab"; }
    else { const j = starNear(e.clientX, e.clientY, 22); if (j !== hoverStar) { hoverStar = j; changed = true; } stage.style.cursor = j ? "pointer" : "grab"; }
    if (changed) kick();
  }
  function clusterAt(x, y) { const k = cam(); let best = null, bd = Infinity;
    for (const c of clusters) { const [cx, cy] = toScreen(c.x, c.y, k), d = Math.hypot(cx - x, cy - y); if (d < c.sz * k.s + 18 && d < bd) { bd = d; best = c; } } return best; }
  function tap(x, y) {
    if (mode === "universe" || !cur) { const c = clusterAt(x, y); if (c) openCluster(c); return; }
    const k = cam();
    const near = cur.members.map(j => { const [sx, sy] = toScreen(...starXY(cur, j), k); return {j, d: Math.hypot(sx - x, sy - y)}; }).filter(o => o.d < 28).sort((a, b) => a.d - b.d);
    if (near.length > 1 && near[1].d < 14) { showChooser(near.slice(0, 6).map(o => o.j), x, y); return; }
    if (near.length) { focusStar(near[0].j); return; }
    if (mode === "star") { unfocusStar(); return; }
    const rec = clusters.filter(c => c !== cur).map(c => { const dx = c.x - cur.x, dy = c.y - cur.y, d = Math.hypot(dx, dy) || 1, f = Math.max(d, RL * 1.22 + c.sz) / d;
      const [sx, sy] = toScreen(cur.x + dx * f, cur.y + dy * f, k); return {c, d: Math.hypot(sx - x, sy - y), r: c.sz * k.s + 16}; }).filter(o => o.d < o.r).sort((a, b) => a.d - b.d)[0];
    if (rec) openCluster(rec.c);                    // a receded neighbour at the edge: go there
  }
  stage.addEventListener("wheel", e => {
    e.preventDefault(); if (fxHook("skip")) return;
    const m = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? H : 1, dx = e.deltaX * m, dy = e.deltaY * m;
    if (e.ctrlKey) { zoomInput(clamp(-dy * .012, -.5, .5), e.clientX, e.clientY, "trackpad"); return; }     // trackpad pinch
    if (Math.abs(dx) > Math.abs(dy) * 1.2) { panInput(dx, 0); return; }                                    // sideways swipe pans
    zoomInput(clamp(-dy * .0022, -.35, .35), e.clientX, e.clientY, Math.abs(dy) < 50 ? "trackpad" : "wheel");
  }, {passive: false});
  document.addEventListener("gesturestart", e => { if (e.target.closest && e.target.closest("#stage")) e.preventDefault(); });   // Safari: pinch zooms the universe, not the page

  document.addEventListener("keydown", e => {
    const inField = e.target.closest && e.target.closest("input, select, textarea");
    if (!inField && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== "Tab" && fxHook("skip")) { e.preventDefault(); return; }
    if (e.key === "Escape") {
      if (!$("results").hidden) { hideResults(); return; } if (!$("sheet").hidden) { toggleSheet(false); return; } if (!$("pool").hidden) { togglePool(false); $("poolBtn").focus(); return; } if (!$("chooser").hidden) { hideChooser(); return; }
      if (inField) { e.target.blur(); return; } back(); return;
    }
    if (inField || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") { const [x, y] = keyAnchor(); zoomInput(.36, x, y, "key"); e.preventDefault(); return; }
    if (e.key === "-" || e.key === "_") { const [x, y] = keyAnchor(); zoomInput(-.36, x, y, "key"); e.preventDefault(); return; }
    if (e.key === "0") { resetView(); return; }
    if (e.key === "/") { e.preventDefault(); $("q").focus(); return; }
    if (e.key === "[") neighbour(-1); if (e.key === "]") neighbour(1);
    if (["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key) && !e.target.closest(".sheet, .panel, .chooser")) {
      const bs = [...$("hits").querySelectorAll("button")]; if (!bs.length) return; e.preventDefault();
      const i = bs.indexOf(document.activeElement), d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
      bs[(i + d + bs.length) % bs.length].focus();
    }
  });
  $("chooser").addEventListener("keydown", e => { const rows = [...$("chooser").querySelectorAll("button")], i = rows.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); rows[(i + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length].focus(); } });
  $("q").addEventListener("input", e => search(e.target.value));
  $("q").addEventListener("focus", e => { if (e.target.value) search(e.target.value); });
  $("q").addEventListener("keydown", e => {
    const bs = [...$("results").querySelectorAll("button")];
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && bs.length) { e.preventDefault(); resIdx = (resIdx + (e.key === "ArrowDown" ? 1 : bs.length - 1) + (resIdx < 0 && e.key === "ArrowUp" ? 1 : 0)) % bs.length;
      bs.forEach((b, i) => b.setAttribute("aria-selected", String(i === resIdx))); $("q").setAttribute("aria-activedescendant", "res" + resIdx); }
    if (e.key === "Enter" && results.length) { e.preventDefault(); go(results[Math.max(0, resIdx)]); }
  });
  document.addEventListener("pointerdown", e => { if (!e.target.closest(".search")) hideResults(); if (!e.target.closest("#sheet, #viewBtn") && !$("sheet").hidden) toggleSheet(false);
    if (!e.target.closest("#pool, #poolBtn") && !$("pool").hidden) togglePool(false); });
  $("back").addEventListener("click", () => { closeCluster(); });
  $("poolBtn").addEventListener("click", () => togglePool($("pool").hidden));
  $("prev").addEventListener("click", () => neighbour(-1));
  $("next").addEventListener("click", () => neighbour(1));
  $("zin").addEventListener("click", () => { const [x, y] = keyAnchor(); zoomInput(.36, x, y, "button"); });
  $("zout").addEventListener("click", () => { const [x, y] = keyAnchor(); zoomInput(-.36, x, y, "button"); });
  $("resetBtn").addEventListener("click", resetView);
  function toggleSheet(on) { $("sheet").hidden = !on; $("viewBtn").setAttribute("aria-expanded", String(on)); }
  $("viewBtn").addEventListener("click", () => toggleSheet($("sheet").hidden));
  $("chips").addEventListener("click", e => { const b = e.target.closest("button"); if (!b || b.dataset.chip === opts.chip) return; opts.chip = b.dataset.chip; remember(); fadeSwap(); rebuild(); });
  $("lens").addEventListener("change", e => { opts.lens = e.target.value; remember(); fadeSwap(); rebuild(); });
  $("thr").addEventListener("input", e => { opts.threshold = +e.target.value / 100; remember();
    for (const c of clusters) C.summarise(c, opts.threshold);
    if (opts.chip === "top") rebuild(true); else { updateCounts(); updateChrome(); afterMove(); kick(); } });
  addEventListener("storage", e => { if (e.key === SAVED) { updateCounts(); if (opts.chip === "saved") rebuild(); } });   // the job list saved something
  // View -> Touch diagnostics (off by default): what the page believes about your fingers and the camera, refreshed 6 times a
  // second outside drawing; it never takes touches (pointer-events: none) and is hidden from screen readers.
  function touchState() {
    const busyWhy = nav.flight ? "travelling" : nav.glide ? "gliding" : (nav.vz || nav.vx || nav.vy) ? "drifting" : nav.touches ? "touching"
      : Math.abs(nav.Zt - nav.Z) > 1e-3 ? "following" : navBusy() ? "settling" : "idle";
    return {fingers: ptrs.size, screen: TS.touches, pinch: !!pinch, drag: !!drag, gesture: nav.gesture ? `${nav.gesture.kind} (level ${nav.gesture.level})` : "-",
      camera: busyWhy, cancelled: TS.cancelled, lost: TS.lost, last: TS.last};
  }
  let diagT = 0;
  $("touchTog").addEventListener("change", e => { const on = e.target.checked, d = $("tdiag"); d.hidden = !on; clearInterval(diagT);
    if (on) diagT = setInterval(() => { const s = touchState(), lv = ["Universe", "Constellation", "Job"][levelOf(nav.Z)];
      d.textContent = `fingers ${s.fingers} (on screen ${s.screen < 0 ? "?" : s.screen})  ${s.pinch ? "pinching" : s.drag ? "dragging" : "no gesture"}  ${s.gesture}\n` +
        `zoom depth ${nav.Z.toFixed(2)}  limits ${ZLO().toFixed(2)} .. ${zHi().toFixed(2)}  level ${lv}${nav.F ? " \u2192 " + short(nav.F.name, 18) : ""}${nav.S ? " \u2192 job" : ""}\n` +
        `camera ${s.camera}  cancelled ${s.cancelled}  lost ${s.lost}  last: ${s.last}`; }, 160); });
  let resizeT;
  addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => { size(); updateChrome(); rebuild(true); }, 150); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkDate(); });
  setInterval(checkDate, 60000);
  mq.addEventListener?.("change", kick);

  // ================================================================ loop: draws only while something moves
  let raf = 0, lastT = 0;
  const fxBusy = () => !!(MOTION.busy && MOTION.busy());   // 3B: an effect still playing (entrance, streaks fading, arrival light)
  function kick() { if (!raf) raf = requestAnimationFrame(loop); }
  let perfOn = false;
  const q = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0;
  function perfText() {                             // the last 120 frames drawn: frame interval (smoothness) and drawing time
    const f = frameLog.slice(-120), gaps = f.map(x => x.gap).filter(x => x > 0).sort((a, b) => a - b), draws = f.map(x => x.dt).sort((a, b) => a - b);
    if (gaps.length < 5) return "Frame timing: move or zoom the view to measure";
    const med = q(gaps, .5);
    return `${Math.round(1000 / med)} fps · frame ${med.toFixed(1)} ms, 95% under ${q(gaps, .95).toFixed(1)} ms\n` +
      `drawing ${q(draws, .5).toFixed(1)} ms, 95% under ${q(draws, .95).toFixed(1)} ms · ${view.length} jobs · ${W}×${H} at ${DPR}x`;
  }
  $("imgTog").addEventListener("change", e => { imagesOn = e.target.checked; clearImages(); frameLog = []; kick(); });   // diagnostic: compare smoothness with and without
  $("perfTog").addEventListener("change", e => { perfOn = e.target.checked; $("perf").hidden = !perfOn; if (perfOn) { frameLog = []; $("perf").textContent = perfText(); } });
  function loop() {
    raf = 0; const t = now(), dt = lastT && t - lastT < 250 ? t - lastT : 16.7; lastT = t;
    navStep(dt); levelState(); const busy = moving() || navBusy(); draw(dt, busy); if (perfOn) $("perf").textContent = perfText();
    if (moving() || navBusy() || busy || fxBusy() || imgPending || (MOTION.live && MOTION.live())) kick(); else lastT = 0;   // after moving: on until every image is exact
  }

  // ================================================================ start
  async function load() {
    size(); updateCounts(); updateChrome();
    const st = $("status");
    try {
      const r = await fetch("jobs.json", {cache: "no-store"});
      data = await r.json();
      if (!r.ok || data.error) throw new Error(data.error || "Job Finder could not load your matches.");
    } catch (e) {
      st.replaceChildren((e && e.message) || "Job Finder could not load your matches.", " ", el("a", {href: "list.html"}, "Open the job list"));
      st.hidden = false; document.body.classList.remove("loading"); $("sub").textContent = ""; return;
    }
    all = data.jobs || [];
    // Performance test (/explore?simulate=1270, also under View): your jobs repeated with new keys up to that many, in this
    // page only. Nothing is saved or sent, and the page says so while it is on.
    const sim = Math.min(3000, Math.floor(+new URLSearchParams(location.search).get("simulate") || 0));
    if (sim > all.length && all.length) {
      const base = all; all = [];
      for (let i = 0; all.length < sim; i++) for (const j of base) { if (all.length >= sim) break; all.push(i ? Object.assign({}, j, {key: `${j.key}#sim${i}`}) : j); }
      document.body.classList.add("simulated");
      $("sim").hidden = false; $("sim").textContent = narrow ? `Test: ${all.length.toLocaleString("en-CA")} simulated jobs · nothing saved`
        : `Performance test: ${all.length.toLocaleString("en-CA")} simulated jobs (your ${base.length} repeated). Nothing is saved.`;
    }
    byKey = new Map(all.map(j => [j.key, j]));
    stateSig = J.update(all, data.closing_zone);
    if (!all.length) { st.textContent = "No active jobs to show yet."; st.hidden = false; }
    rebuild();
    document.body.classList.remove("loading"); fxHook("enter"); document.body.dataset.ready = "1";
  }
  (document.fonts && document.fonts.ready ? Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 800))]) : Promise.resolve()).then(load);

  // read-only view of what is on screen, for the automated browser checks (e2e/universe_checks.py); changes nothing
  window.JFUniverseInspect = {
    state: () => ({mode, lens: opts.lens, chip: opts.chip, threshold: opts.threshold, cur: cur && cur.id, sel: selJob && selJob.key, cam: cam(), uniCam, conScale: conScale(),
      openAt: openAt(), busy: moving() || navBusy(), fxBusy: fxBusy(), sharpening: imgPending, images: {exact: [...cimg.keys()].length}, labels: labelsDrawn, level: level(), intro: MOTION.on.intro ? !!fxHook("intro") : false, jobs: all.length, shown: view.length, panel: panelOpen,
      look: {...LOOK, stars: lookStars()}, stage: {approach: APPROACH, unfold: UNFOLD, depth: D_IN},
      depth: {Z: nav.Z, t: DEPTH.t, f: DEPTH.f, F: nav.F && nav.F.id, S: nav.S && nav.S.key, Z0: Z0(), Z1: Z1(), Zs0: Zs0(), Zs1: Zs1(), sB: sB(), lo: ZLO(), hi: zHi(),
        vz: nav.vz, vx: nav.vx, vy: nav.vy, glide: !!nav.glide, flight: !!nav.flight, zA: zA(), sA: sA(), ZU: ZU(), ZC: ZC(), touch: touchState()}, fx: MOTION.inspect ? MOTION.inspect() : null}),
    clusters: () => clusters.map(c => ({id: c.id, name: c.name, n: c.n, med: c.med, lo: c.lo, hi: c.hi, prio: c.prio, soon: c.soon, emp: c.emp || null,
      family: c.family, pooled: c.pooled || null, split: c.split || null, x: c.x, y: c.y, sz: c.sz, keys: c.members.map(j => j.key), label: clusterLabel(c), second: secondLine(c)})),
    screen: (x, y) => toScreen(x, y), star: key => { const c = nav.F; if (!c) return null; const j = byKey.get(key); return j && c.pos.has(key) ? toScreen(...starXY(c, j)) : null; },
    frames: () => frameLog.slice(), clearFrames: () => { frameLog = []; },
    images: () => ({count: cimg.size, px: cimgPx}),
    setImages: on => { imagesOn = on; clearImages(); draw(16.7, false); },
    reset: () => resetView(), zoomBy: dl => { const [x, y] = visualCentre(); zoomInput(dl, x, y, "wheel"); },
    // for the checks: the canvas drawn with and without constellation images, compared pixel by pixel (mean difference, 0-255)
    compareImages: () => { const read = () => g.getImageData(0, 0, cv.width, cv.height).data;
      imagesOn = false; clearImages(); draw(16.7, false); const a = read(); imagesOn = true; draw(16.7, false); const b = read();
      const BG = [9, 12, 29];                        // what you see: each pixel over the dark sky behind the canvas
      let sum = 0, big = 0; for (let i = 0; i < a.length; i += 4) { let d = 0;
        for (let ch = 0; ch < 3; ch++) d = Math.max(d, Math.abs((a[i + ch] - BG[ch]) * a[i + 3] - (b[i + ch] - BG[ch]) * b[i + 3]) / 255);
        sum += d; if (d > 48) big++; }
      return {mean: sum / (a.length / 4), share_over_48: big / (a.length / 4), images: cimg.size}; },
  };
  window.JFUniverseMotion = {MOTION, LAYERS};      // the hooks Phase 3B builds on
  // what ui/universe-fx.js may read and do: reading the view, and the same camera moves the controls use (nothing else)
  window.JFUniverseCore = {
    get W() { return W; }, get H() { return H; }, get DPR() { return DPR; }, get narrow() { return narrow; }, get coarse() { return coarse; },
    get mode() { return mode; }, get cur() { return cur; }, get clusters() { return clusters; }, get uniCam() { return uniCam; }, get wb() { return wb; },
    get depth() { return {t: DEPTH.t, f: DEPTH.f, F: nav.F, S: nav.S, flight: !!nav.flight, glide: !!nav.glide, touches: nav.touches, mx: nav.mx, my: nav.my,
      steering: !nav.glide && !nav.flight && now() - nav.lastInput < 300}; },
    stage: {approach: APPROACH, unfold: UNFOLD},
    get prefs() { return prefs; }, R, RL, MINT, cam, toScreen, stretch, conScale, visualCentre, level, reduced, glides, clamp, smooth, E, now,
    glow: (ctx, x, y, r, col, a) => { const m = g; g = ctx; try { glow(x, y, r, col, a); } finally { g = m; } }, short,
    setCam(x, y, s, r = 0) { nav.Z = nav.Zt = nav.Zraw = LN(s); place({x, y, s}); camNow.r = r; },
    flyTo, lookAt, openCluster, unfocusStar, interrupt, kick, remember, showTip, announce, afterMove, updateChrome, placeHits,
    sharpness() { size(); clearImages(); kick(); },     // after a change of the drawing resolution (MOTION.dprCap)
  };
})();
