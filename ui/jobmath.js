"use strict";
// Job Finder: deadline and match rules shared by the Universe (ui/universe.js).
// Everything between the two COPIED markers is copied word for word from ui/explore.js (Radar and Horizon), so the Universe
// shows exactly the same match % and deadlines. tests/test_ui_universe.py fails if the two ever differ.
// Data: the job summaries from /api/jobs. Nothing here makes a request or stores anything.
(() => {
  let jobs = [];
  // ---- COPIED from ui/explore.js: begin
  const TZ = "America/Edmonton";                           // display time zone
  const EMPLOYER_TZ = {"vpd-civilian": "America/Vancouver", "edmonton": "America/Edmonton", "alberta": "America/Edmonton", "calgary": "America/Edmonton"};
  const FALLBACK_TZ = "America/Vancouver";                 // a source not listed above: the server's closing zone (data.closing_zone,
  let serverZone = FALLBACK_TZ;                             //   from filters.toml; Pacific, the latest), so it is never closed early
  const TZ_LABEL = {"America/Vancouver": "Vancouver time", "America/Edmonton": "Alberta time"};
  const SOURCES = {
    "vpd-civilian": "Vancouver Police (civilian)", "edmonton": "City of Edmonton", "alberta": "Government of Alberta", "calgary": "City of Calgary",
  };
  const ORDER = ["alberta", "calgary", "edmonton", "vpd-civilian"];
  // Horizon bands, nearest the horizon first. share = part of the band area's height.
  const BANDS = [
    {id: "d0", label: "0–3 days", lo: -Infinity, hi: 3, share: 0.30},
    {id: "d1", label: "4–7 days", lo: 4, hi: 7, share: 0.24},
    {id: "d2", label: "8–14 days", lo: 8, hi: 14, share: 0.26},
    {id: "d3", label: "15+ days", lo: 15, hi: Infinity, share: 0.20},
  ];
  const STRONG = 0.75, SOON = 7;                    // highlight: at least 75% of essentials appear met and closes within 7 days
  const isDate = iso => typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const dayNum = iso => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
  // Clock rules for Alberta and Vancouver come from ui/zones.js (built in, including the 2026 permanent-time change), never
  // from the browser's own time-zone data, which may be out of date. Other zones (none today) fall back to the browser.
  const Z = window.JFZones;
  // a time zone named in the posting's own closing text wins over the source's usual one
  const tzOf = j => { const a = Z.abbreviation(j.closing_text); return a ? a.tz : EMPLOYER_TZ[j.source] || serverZone; };
  const zoneName = tz => TZ_LABEL[tz] || tz.replace(/^.*\//, "").replace(/_/g, " ") + " time";
  // the wall clock in a time zone at an instant: its date (YYYY-MM-DD), minutes past midnight, and the same wall time as a UTC number
  function wall(tz, ms) {
    const off = Z.offset(tz, ms);
    if (off != null) {
      const w = new Date(Math.floor(ms / 1000) * 1000 + off * 60000);
      return {date: w.toISOString().slice(0, 10), mins: w.getUTCHours() * 60 + w.getUTCMinutes(), asUTC: w.getTime()};
    }
    const p = {};
    for (const x of new Intl.DateTimeFormat("en-CA", {timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit"}).formatToParts(new Date(ms))) p[x.type] = x.value;
    const h = +p.hour % 24;
    return {date: `${p.year}-${p.month}-${p.day}`, mins: h * 60 + +p.minute, asUTC: Date.UTC(+p.year, +p.month - 1, +p.day, h, +p.minute, +p.second)};
  }
  // the instant of a wall-clock time (date + minutes past midnight) in a time zone
  function zoned(iso, mins, tz) {
    const [y, m, d] = iso.split("-").map(Number), want = Date.UTC(y, m - 1, d, 0, mins);
    let t = want;
    for (let i = 0; i < 3; i++) t += want - wall(tz, t).asUTC;
    return t;
  }
  // a closing time stated in the posting with AM/PM ("Nov 3, 2026 11:59:00 PM (ABT)"); a time without AM/PM is not trusted
  function statedTime(text) {
    const m = /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp])\.?\s?[Mm]\b/.exec(text || "");
    if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] > 59) return null;
    return ((+m[1] % 12) + (/p/i.test(m[3]) ? 12 : 0)) * 60 + +m[2];
  }
  const clock = mins => `${(Math.floor(mins / 60) % 12) || 12}:${String(mins % 60).padStart(2, "0")} ${mins < 720 ? "AM" : "PM"}`;
  const longDate = iso => new Date(dayNum(iso) * 86400000).toLocaleDateString("en-CA", {timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric"});
  const inEdmonton = ms => { const off = Z.offset(TZ, ms);
    return new Date(ms + (off ?? 0) * 60000).toLocaleString("en-CA", {timeZone: off == null ? TZ : "UTC", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit"}); };
  const nextDay = iso => new Date((dayNum(iso) + 1) * 86400000).toISOString().slice(0, 10);
  // short deadline wording, used on stars, in the list of crowded stars and in the details
  function daysText(j) {
    if (j._d == null) return "Closing date unknown, not confirmed open";
    const zone = zoneName(j._tz);
    if (j._past) return j._d === 0 && j._time != null ? `Closed today at ${clock(j._dlMins)} ${zone}` : `Closed: the closing date has passed (${zone})`;
    const when = j._time != null ? ` at ${clock(j._dlMins)} ${zone}` : ` (end of day, ${zone})`;
    return j._d === 0 ? "Closes today" + when : j._d === 1 ? "Closes tomorrow" + when : `Closes in ${j._d} days`;
  }
  // the full closing line in the details: the date, the time or "end of day", and, for another time zone, Edmonton's equivalent
  function closesText(j) {
    if (j._d == null) return "Unknown, not confirmed open";
    const zone = zoneName(j._tz), edm = j._tz !== TZ;
    if (j._time != null && j._readings) return `${longDate(j.closing_date)}, ${clock(j._time)} ${j._abbr} as posted. ${j._abbr} is ${j._readings}, ` +
      `so the later reading is used: ${longDate(j._dlDate)}, ${clock(j._dlMins)} ${zone}` + (edm ? `; ${inEdmonton(j._deadline)} in Edmonton` : "");
    if (j._time != null) return `${longDate(j.closing_date)}, ${clock(j._time)} ${zone} (from the posting)` +
      (edm ? `; ${inEdmonton(j._deadline)} in Edmonton` : "");
    return `${longDate(j.closing_date)}, end of day, ${zone}; no closing time stated` +
      (edm ? ` (by ${inEdmonton(zoned(j.closing_date, 1439, j._tz))} in Edmonton at the latest)` : "");
  }
  const bandOf = d => d == null ? null : BANDS.find(b => d <= b.hi && d >= b.lo) || BANDS[0];

  // share of essentials that appear met (partly met = half); null when the matcher read no essential requirements
  function matchOf(j) {
    const e = j.essential || {}, total = ["met", "partial", "unclear", "no_evidence", "unmet"].reduce((t, k) => t + (e[k] || 0), 0);
    return total ? ((e.met || 0) + 0.5 * (e.partial || 0)) / total : null;
  }
  const pctText = m => m == null ? "No essential requirements read" : `${Math.round(m * 100)}% of essentials appear met`;

  // The moment a job's deadline passes, in its employer's time zone:
  //   only a date: the end of that day (the next local midnight); no time is invented.
  //   a stated time: that minute is still open. If the posting names a zone abbreviation whose fixed offset differs from the
  //   zone's actual clock on that date (e.g. "MST" after Alberta moved to ABT), both readings are possible: the LATER one is
  //   used, so an unclear deadline is never treated as closed early, and the details say so.
  function deadlineOf(j) {
    const cd = j.closing_date, tz = j._tz;
    j._time = statedTime(j.closing_text);
    j._abbr = null; j._readings = null;
    if (j._time == null) return {at: zoned(nextDay(cd), 0, tz), dateOnly: true};
    let at = zoned(cd, j._time, tz);
    const a = Z.abbreviation(j.closing_text);
    if (a && a.offset != null && a.tz === tz) {
      const [y, m, d] = cd.split("-").map(Number), literal = Date.UTC(y, m - 1, d, 0, j._time) - a.offset * 60000;
      if (literal !== at) {
        j._abbr = a.abbr;
        j._readings = `UTC${a.offset / 60}, but ${zoneName(tz)} was UTC${Z.offset(tz, at) / 60} on that date`;
        at = Math.max(at, literal);
      }
    }
    return {at: at + 60000, dateOnly: false};                // open through the stated minute
  }
  // deadline state of every job, worked out in its employer's time zone at this moment
  function derive() {
    const now = Date.now();
    for (const j of jobs) {
      j._m = matchOf(j);
      j._tz = tzOf(j);
      const here = wall(j._tz, now);
      if (!isDate(j.closing_date)) { j._time = null; j._d = null; j._past = false; }
      else {
        const dl = deadlineOf(j);
        j._deadline = dl.dateOnly ? dl.at : dl.at - 60000;    // shown: the end of the day, or the stated minute
        const local = wall(j._tz, dl.at - (dl.dateOnly ? 1 : 60000));
        j._dlDate = local.date; j._dlMins = local.mins;
        j._d = dayNum(local.date) - dayNum(here.date);
        j._past = now >= dl.at;
      }
      j._band = j._d == null ? null : j._past ? BANDS[0] : bandOf(j._d);
      j._strong = !j._past && j._m != null && j._m >= STRONG && j._d != null && j._d <= SOON;
      j._pulse = !j._past && j._d != null && j._d <= 3;
    }
    return jobs.map(j => `${j._d}:${j._past ? 1 : 0}`).join(",");
  }
  // ---- COPIED from ui/explore.js: end

  // set the jobs, work out every job's match and deadline state now; returns a signature that changes when a deadline moves on
  function update(list, closingZone) {
    if (typeof closingZone === "string" && /^[A-Za-z_]+\/[A-Za-z_]+/.test(closingZone)) serverZone = closingZone;
    jobs = list;
    return derive();
  }
  window.JFJobs = {update, matchOf, daysText, closesText, pctText, srcName: s => SOURCES[s] || s || "Other source", SOURCES, ORDER, BANDS};
})();
