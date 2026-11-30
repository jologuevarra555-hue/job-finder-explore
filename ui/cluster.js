"use strict";
// Job Finder: adaptive clustering and layout for the Universe (ui/universe.js).
// Pure functions: jobs in, constellations out. No requests, no storage, no randomness: the same jobs on the same screen
// always give the same constellations in the same places. Runs in the browser (window.JFCluster) and in node for the tests.
//
// A job's fields used here: key, title, source (employer), department (copied from the posting, or null), and from
// ui/jobmath.js: _m (share of essentials met, or null), _d (days left, or null), _past, _band.
// Nothing is guessed: a posting that names no department is shown as "Department not listed", never given one.
(function (root) {
  const SOURCES = {"alberta": "Government of Alberta", "calgary": "City of Calgary", "edmonton": "City of Edmonton", "vpd-civilian": "Vancouver Police (civilian)"};
  const SHORT = {"alberta": "Alberta", "calgary": "Calgary", "edmonton": "Edmonton", "vpd-civilian": "Vancouver Police"};
  const COLOURS = {"alberta": "#e9c46a", "calgary": "#ff7a9e", "edmonton": "#b98cff", "vpd-civilian": "#5aa9ff"};
  const ORDER = ["alberta", "calgary", "edmonton", "vpd-civilian"];
  const empName = s => SOURCES[s] || s || "Other employer";
  const empShort = s => SHORT[s] || s || "Other";
  const empColour = s => COLOURS[s] || "#c9ced9";

  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };
  const slug = s => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "x";
  const byText = (a, b) => a < b ? -1 : a > b ? 1 : 0;

  // match quarters, strongest first, and deadline groups, soonest first (the same day bands as Horizon)
  const QUARTERS = [{id: "q3", name: "75–100% of essentials met"}, {id: "q2", name: "50–74% of essentials met"}, {id: "q1", name: "25–49% of essentials met"},
    {id: "q0", name: "0–24% of essentials met"}, {id: "qn", name: "No essentials read"}];
  const QSHORT = {q3: "75–100% match", q2: "50–74% match", q1: "25–49% match", q0: "0–24% match", qn: "no essentials read"};
  const quarterOf = j => j._m == null ? "qn" : "q" + Math.min(3, Math.floor(j._m * 4));
  const DEADLINES = [{id: "d0", name: "Closes within 3 days"}, {id: "d1", name: "Closes in 4–7 days"}, {id: "d2", name: "Closes in 8–14 days"},
    {id: "d3", name: "Closes in 15+ days"}, {id: "past", name: "Deadline passed since the last refresh"}, {id: "unknown", name: "Closing date not stated"}];
  const DSHORT = {d0: "closes within 3 days", d1: "closes in 4–7 days", d2: "closes in 8–14 days", d3: "closes in 15+ days", past: "deadline passed", unknown: "date not stated"};
  const deadlineOf = j => j._d == null ? "unknown" : j._past ? "past" : (j._band && j._band.id) || "d0";

  const LENSES = {
    department: {name: "Department", families: ORDER},
    employer: {name: "Employer", families: ORDER},
    match: {name: "Match strength", families: QUARTERS.map(q => q.id)},
    deadline: {name: "Deadline urgency", families: DEADLINES.map(d => d.id)},
  };

  function groupBy(list, keyOf) {
    const m = new Map();
    for (const j of list) { const k = keyOf(j); if (!m.has(k)) m.set(k, []); m.get(k).push(j); }
    return m;
  }

  // a cluster's numbers: count, median and range of match, match quarters, closing within 3 days, at or above the threshold
  function summarise(c, threshold) {
    const ms = c.members.map(j => j._m).filter(m => m != null).sort((a, b) => a - b);
    c.n = c.members.length;
    c.med = ms.length ? ms[Math.floor(ms.length / 2)] : null;
    c.lo = ms.length ? ms[0] : null; c.hi = ms.length ? ms[ms.length - 1] : null;
    c.q = [0, 0, 0, 0, 0];                                  // 0–24, 25–49, 50–74, 75–100, none
    for (const j of c.members) c.q[j._m == null ? 4 : Math.min(3, Math.floor(j._m * 4))]++;
    c.soon = c.members.filter(j => !j._past && j._d != null && j._d <= 3).length;
    c.prio = c.members.filter(j => j._m != null && j._m >= threshold).length;
    return c;
  }

  // splitting a constellation that is too big: by these, in turn, and finally into numbered parts
  const SPLITS = {
    quarter: {of: quarterOf, order: QUARTERS.map(q => q.id), name: k => QSHORT[k]},
    deadline: {of: deadlineOf, order: DEADLINES.map(d => d.id), name: k => DSHORT[k]},
    employer: {of: j => j.source || "", order: ORDER, name: k => empShort(k)},
  };
  const SPLIT_ORDER = {department: ["quarter", "deadline"], employer: ["quarter", "deadline"], match: ["employer", "deadline"], deadline: ["quarter", "employer"]};
  const rankOrder = (a, b) => ((b._m ?? -1) - (a._m ?? -1)) || byText(a.title || "", b.title || "") || byText(a.key, b.key);

  function capSplit(c, ways, cap) {
    if (c.members.length <= cap) return [c];
    for (let w = 0; w < ways.length; w++) {
      const sp = SPLITS[ways[w]], g = groupBy(c.members, sp.of);
      if (g.size < 2) continue;
      const keys = [...g.keys()].sort((a, b) => (sp.order.indexOf(a) + 1 || 99) - (sp.order.indexOf(b) + 1 || 99) || byText(a, b));
      return keys.flatMap(k => capSplit(Object.assign({}, c, {id: c.id + "-" + slug(k), name: `${c.name} · ${sp.name(k)}`, members: g.get(k),
        split: (c.split ? c.split + ", " : "") + sp.name(k)}), ways.slice(w + 1), cap));
    }
    const sorted = c.members.slice().sort(rankOrder), parts = Math.ceil(sorted.length / cap), size = Math.ceil(sorted.length / parts);
    return Array.from({length: parts}, (_, i) => Object.assign({}, c, {id: `${c.id}-part${i + 1}`, name: `${c.name} · part ${i + 1} of ${parts}`,
      members: sorted.slice(i * size, (i + 1) * size), split: (c.split ? c.split + ", " : "") + `part ${i + 1} of ${parts}, strongest matches first`}));
  }

  // jobs -> constellations. target: about how many fit the screen. Small sets (<= small) become a single Radar.
  function build(jobs, opts) {
    const lens = LENSES[opts.lens] ? opts.lens : "department", cap = opts.cap || 70, threshold = opts.threshold ?? .9;
    if (!jobs.length) return [];
    jobs = jobs.slice().sort((a, b) => byText(a.key, b.key));      // input order never matters
    let out;
    if (jobs.length <= (opts.small ?? 30)) out = [{id: "all", name: "All jobs", family: "all", members: jobs.slice()}];
    else if (lens === "department") out = departments(jobs, Math.max(4, opts.target || 16));
    else if (lens === "employer") out = [...groupBy(jobs, j => j.source || "")].map(([s, m]) => ({id: "emp-" + slug(s), name: empName(s), family: s, emp: s, members: m}));
    else if (lens === "match") out = [...groupBy(jobs, quarterOf)].map(([q, m]) => ({id: "match-" + q, name: QUARTERS.find(x => x.id === q).name, family: q, members: m}));
    else out = [...groupBy(jobs, deadlineOf)].map(([d, m]) => ({id: "deadline-" + d, name: DEADLINES.find(x => x.id === d).name, family: d, members: m}));
    const fam = jobs.length <= (opts.small ?? 30) ? ["all"] : LENSES[lens].families;
    out.sort((a, b) => (fam.indexOf(a.family) + 1 || 99) - (fam.indexOf(b.family) + 1 || 99) || byText(a.id, b.id));
    const final = out.flatMap(c => capSplit(c, SPLIT_ORDER[lens], cap));
    const seen = new Set();
    for (const c of final) {
      while (seen.has(c.id)) c.id += "-b"; seen.add(c.id); c.lens = lens;
      if (c.pooled) c.pooled = [...groupBy(c.members, j => j.department || "Department not listed")].map(([name, m]) => ({name, n: m.length}))
        .sort((a, b) => b.n - a.n || byText(a.name, b.name));      // the departments in THIS constellation (also after a split)
      summarise(c, threshold);
    }
    return final;
  }

  function departments(jobs, target) {
    const groups = [...groupBy(jobs, j => (j.source || "") + "|" + (j.department || ""))].map(([k, m]) => {
      const [src, dept] = [k.slice(0, k.indexOf("|")), k.slice(k.indexOf("|") + 1)];
      return {src, dept: dept || null, members: m};
    });
    let K = 1, big, small;
    for (;;) {                                        // the smallest department size that makes everything fit
      big = groups.filter(g => g.members.length >= K); small = groups.filter(g => g.members.length < K);
      if (big.length + new Set(small.map(g => g.src)).size <= target || K > 1000) break;
      K++;
    }
    const name = g => g.dept || `${empName(g.src)} · department not listed`;
    const out = big.map(g => ({id: "dept-" + slug(g.src) + "-" + (g.dept ? slug(g.dept) : "not-listed"), name: name(g), family: g.src, emp: g.src,
      department: g.dept, notListed: !g.dept, members: g.members}));
    for (const src of [...new Set(small.map(g => g.src))]) {
      const pool = small.filter(g => g.src === src);
      if (pool.length === 1) { const g = pool[0]; out.push({id: "dept-" + slug(src) + "-" + (g.dept ? slug(g.dept) : "not-listed"), name: name(g), family: src, emp: src,
        department: g.dept, notListed: !g.dept, members: g.members}); continue; }
      out.push({id: "dept-" + slug(src) + "-other", name: `Other ${empName(src)} departments`, family: src, emp: src,
        pooled: pool.map(g => ({name: name(g), n: g.members.length})).sort((a, b) => b.n - a.n || byText(a.name, b.name)),
        members: pool.flatMap(g => g.members)});
    }
    return out;
  }

  // world layout: constellations around you. Angle: a slice per family (employer, quarter or deadline group);
  // distance: the median match (closer = higher); size: grows with the square root of the count.
  const R = 1000, RL = 430;
  function layout(clusters, stretch) {
    const n = clusters.reduce((t, c) => t + c.n, 0), lane = .18;
    if (clusters.length === 1) { const c = clusters[0]; c.x = 0; c.y = 0; c.sz = 60; c.ang = 0; c.prev = c.next = c; }
    else {
      const fams = [...new Set(clusters.map(c => c.family))];
      let a = -Math.PI / 2 + lane / 2;
      for (const f of fams) {
        const cs = clusters.filter(c => c.family === f).sort((p, q) => hash(p.id) - hash(q.id)), tot = cs.reduce((t, c) => t + c.n, 0);
        const span = (Math.PI * 2 - lane) * tot / n; let b = a;
        for (const c of cs) { const sp = span * c.n / tot; c.ang = b + sp / 2; b += sp;
          const rr = (.26 + .66 * (1 - (c.med ?? 0))) * R; c.x = Math.cos(c.ang) * rr * stretch; c.y = Math.sin(c.ang) * rr; c.sz = 20 + 9.5 * Math.sqrt(c.n); }
        a += span;
      }
      for (let it = 0; it < 160; it++) for (let i = 0; i < clusters.length; i++) for (let k = i + 1; k < clusters.length; k++) {
        const p = clusters[i], q = clusters[k], dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || .01, min = p.sz + q.sz + 46;
        if (d < min) { const f = (min - d) / 2 / d; p.x -= dx * f; p.y -= dy * f; q.x += dx * f; q.y += dy * f; }
      }
      const order = clusters.slice().sort((p, q) => Math.atan2(p.y, p.x) - Math.atan2(q.y, q.x));
      order.forEach((c, i) => { c.prev = order[(i - 1 + order.length) % order.length]; c.next = order[(i + 1) % order.length]; });
    }
    for (const c of clusters) {                     // each star's place in its constellation's own Radar (you at its centre)
      c.pos = new Map();
      const js = c.members.slice().sort((p, q) => hash(p.key) - hash(q.key) || byText(p.key, q.key));
      js.forEach((j, i) => { const an = -Math.PI / 2 + (i + .5) / js.length * Math.PI * 2, h = hash(j.key + "r"), h2 = hash(j.key + "i"), h3 = hash(j.key + "s");
        const rr = j._m == null ? RL * 1.04 : RL * (.16 + .84 * (1 - j._m) + (h - .5) * .05), ia = h2 * Math.PI * 2, ir = (.5 + .32 * Math.sqrt(h3)) * c.sz;
        c.pos.set(j.key, {lx: Math.cos(an) * rr, ly: Math.sin(an) * rr, ix: Math.cos(ia) * ir, iy: Math.sin(ia) * ir, side: h < .5 ? -1 : 1}); });
      c.rank = c.members.slice().sort(rankOrder);
      c.rank.forEach((j, i) => { c.pos.get(j.key).order = c.rank.length > 1 ? i / (c.rank.length - 1) : 0; });
    }
    return clusters;
  }

  const API = {build, layout, summarise, LENSES, QUARTERS, DEADLINES, empName, empShort, empColour, hash, R, RL, ORDER};
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.JFCluster = API;
})(typeof window !== "undefined" ? window : this);
