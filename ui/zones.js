"use strict";
// Job Finder: clock rules for the employers' time zones, built in so deadlines never depend on the browser's own time-zone
// data. That data can be out of date: browsers released before the 2026 change still turn Alberta's and B.C.'s clocks back
// an hour on November 1, 2026.
//
//   Until the clocks went forward on Sunday, March 8, 2026 (2:00 a.m. local), the usual North American rules:
//     2007 onward: daylight time from the 2nd Sunday of March to the 1st Sunday of November (2:00 a.m. local);
//     1987-2006:   from the 1st Sunday of April to the last Sunday of October.
//   From March 8, 2026: permanent time, with no change on November 1, 2026 or later.
//     Alberta: Alberta Time (ABT), UTC-6.   British Columbia: Pacific time (PCT), UTC-7.
//   Before 1987, and any other time zone, are left to the browser (no rule here: offset() returns null).
//
// Used by ui/explore.js (window.JFZones) and by the Python tests (node, module.exports).
(function (root) {
  const RULES = {
    "America/Edmonton": {std: -420, dst: -360, name: "Alberta time", now: "ABT"},
    "America/Vancouver": {std: -480, dst: -420, name: "Vancouver time", now: "PCT"},
  };
  const PERMANENT_FROM_YEAR = 2026;            // the spring change of this year was the last one
  const FIRST_RULE_YEAR = 1987;

  // day of the month of the nth Sunday (n > 0) or the last Sunday (n < 0) of month m (0 = January) in year y
  function sunday(y, m, n) {
    if (n > 0) return 1 + (7 - new Date(Date.UTC(y, m, 1)).getUTCDay()) % 7 + 7 * (n - 1);
    const last = new Date(Date.UTC(y, m + 1, 0));
    return last.getUTCDate() - last.getUTCDay();
  }
  // [start, end) of daylight time in year y, as UTC milliseconds
  function daylight(y, r) {
    const s = y >= 2007 ? [2, sunday(y, 2, 2)] : [3, sunday(y, 3, 1)];
    const e = y >= 2007 ? [10, sunday(y, 10, 1)] : [9, sunday(y, 9, -1)];
    return [Date.UTC(y, s[0], s[1], 2) - r.std * 60000, Date.UTC(y, e[0], e[1], 2) - r.dst * 60000];
  }
  // minutes from UTC (negative = behind UTC) in time zone tz at the instant ms, or null when there is no built-in rule
  function offset(tz, ms) {
    const r = RULES[tz];
    if (!r || !Number.isFinite(ms)) return null;
    const y = new Date(ms).getUTCFullYear();
    if (y < FIRST_RULE_YEAR) return null;
    if (ms >= daylight(PERMANENT_FROM_YEAR, r)[0]) return r.dst;
    const [s, e] = daylight(y, r);
    return ms >= s && ms < e ? r.dst : r.std;
  }

  // Time zone abbreviations a posting may use, with the fixed offset each one names (null = "that zone's local time").
  // MST/MDT/PST/PDT are the older names; ABT and PCT the permanent ones. MT/PT/Mountain/Pacific just name the zone.
  const ABBR = {
    ABT: ["America/Edmonton", -360], MDT: ["America/Edmonton", -360], MST: ["America/Edmonton", -420], MT: ["America/Edmonton", null],
    PCT: ["America/Vancouver", -420], PDT: ["America/Vancouver", -420], PST: ["America/Vancouver", -480], PT: ["America/Vancouver", null],
  };
  function abbreviation(text) {
    const m = /\b(ABT|MDT|MST|MT|PCT|PDT|PST|PT)\b/.exec(text || "");
    if (m) return {abbr: m[1], tz: ABBR[m[1]][0], offset: ABBR[m[1]][1]};
    const w = /\b(mountain|pacific)\b/i.exec(text || "");
    if (w) return {abbr: w[1], tz: /mountain/i.test(w[1]) ? "America/Edmonton" : "America/Vancouver", offset: null};
    return null;
  }

  const api = {RULES, offset, abbreviation, ABBR};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.JFZones = api;
})(typeof window !== "undefined" ? window : this);
