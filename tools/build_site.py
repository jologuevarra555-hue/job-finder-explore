"""Builds the public static site from the accepted Universe (P1.1) and the profile-free feed. Copies only; the private repo
is never changed. Usage: build_site.py SRC_REPO FEED OUT"""
import shutil, sys
from pathlib import Path
src, feed, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
if out.exists():
    shutil.rmtree(out)
(out / "ui" / "fonts").mkdir(parents=True)
for f in ("zones.js", "jobmath.js", "cluster.js", "universe.js", "universe-fx.js", "universe.css"):
    shutil.copy(src / "ui" / f, out / "ui" / f)
for f in (src / "ui" / "fonts").iterdir():
    shutil.copy(f, out / "ui" / "fonts" / f.name)
shutil.copy(feed, out / "jobs.json")
shutil.copy(feed.with_name("postings.json"), out / "postings.json")
shutil.copy(Path(__file__).with_name("list.html"), out / "index.html")   # the home page: the job list (jobs left, posting right)
def patch(path, pairs):
    s = path.read_text(encoding="utf-8")
    for a, b in pairs:
        n = s.count(a)
        assert n >= 1, (path.name, a)
        s = s.replace(a, b)
    path.write_text(s, encoding="utf-8")
html = (src / "ui" / "universe.html").read_text(encoding="utf-8")
(out / "explore.html").write_text(html, encoding="utf-8")   # the visual Explore screen, one click away
# a project site lives under /<repo>/, so every address becomes relative; the job list, Sources and the classic screens need
# the private app (and your profile), so their links are hidden
patch(out / "explore.html", [('href="/ui/', 'href="ui/'), ('src="/ui/', 'src="ui/'),
                           ('<a class="pill" id="listBtn" href="/list"', '<a class="pill" id="listBtn" href="./"'),
                           ('<a class="pill" href="/?simulate=1270">', '<a class="pill" href="?simulate=1270">'),
                           ('<a class="pill" href="/">Your jobs</a>', '<a class="pill" href="explore.html">All jobs</a>'),
                           ('<a class="pill" href="/explore?classic">Classic Radar and Horizon</a>', ''),
                           ('<a class="pill" href="/list">List view (the job list)</a>', '<a class="pill" href="./">List view (the job list)</a>')])
patch(out / "ui" / "universe.js", [('fetch("/api/jobs"', 'fetch("jobs.json"'),
                                   ('el("a", {class: "pill", href: "/list"}, "List view")', 'el("a", {class: "pill", href: "./#" + encodeURIComponent(j.key)}, "Full posting")'),
                                   (', " ", el("a", {href: "/list"}, "Open the job list")', ', " ", el("a", {href: "./"}, "Open the job list")')])
patch(out / "ui" / "universe.css", [('url("/ui/fonts/', 'url("fonts/')])   # relative to the stylesheet
# public version: job postings only. Everything that speaks of "your" match is removed (the feed has no match data)
import json
made = json.loads(feed.read_text(encoding="utf-8"))["collected"]
patch(out / "explore.html", [('<h1 id="title">Your universe</h1>', '<h1 id="title">Job universe</h1>'),
    ('<button class="chip" type="button" data-chip="top" aria-pressed="false">', '<button class="chip" type="button" data-chip="top" aria-pressed="false" style="display:none">'),
    ('<h2>Priority threshold</h2>', '<h2 style="display:none">Priority threshold</h2>'),
    ('<label class="thr"><input type="range" id="thr"', '<label class="thr" style="display:none"><input type="range" id="thr"'),
    ('<p class="note" id="thrNote">', '<p class="note" id="thrNote" style="display:none">'),
    ('<h2>Earlier screens</h2>', ''),
    ("<p class=\"note\">Match % is the share of a job's essential requirements that appear met in your profile, partly met counting as half.",
     f"<p class=\"note\">Public job board: postings from public employer job sites, as last collected (job data from {made}). Always confirm details on the posting itself.")])
patch(out / "ui" / "universe.js", [
    ('const range = c => c.lo == null ? "no essentials read" :', 'const range = c => c.lo == null ? "" :'),
    ('bits.push(range(c)); if (c.prio)', 'if (range(c)) bits.push(range(c)); if (c.prio)'),
    ('$("title").textContent = "Your universe";', '$("title").textContent = "Job universe";'),
    ('few enough to show as one Radar. Closer to you means more essentials appear met.`', 'few enough to show as one constellation.`'),
    (' · closer = higher typical match`', '`'),
    ('grouped by ${lensWord()}. Closer to you means a higher typical match.`', 'grouped by ${lensWord()}.`'),
    ('range(c) + (c.med == null ? "" : ` · typical ${pctR(c.med)}%`), ', ''),
    ('`${range(c)} of essentials appear met${typical}`', '""'),
    ('el("div", {class: "pct"}, j._m == null ? "—" : pctR(j._m) + "%", el("small", {}, j._m == null ? "no essential requirements read" : "of essentials appear met")),', 'null,'),
    ('c.lo == null ? "no essentials read" : `${pctR(c.lo)} to ${pctR(c.hi)}% of essentials appear met, typical ${pctR(c.med)}%`,', '"",'),
    ('c.lo == null ? "No essentials read" : `${range(c)} of essentials appear met · typical ${pctR(c.med)}%`, el("br"),', '')])
# the list used to be list.html: keep old links working
(out / "list.html").write_text('<!doctype html><meta charset="utf-8"><title>Job Finder</title><script>location.replace("./" + location.hash)</script><a href="./">Open the job list</a>\n')
(out / ".nojekyll").write_text("")
print("built", sorted(p.relative_to(out).as_posix() for p in out.rglob("*") if p.is_file()))
