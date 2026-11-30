"""The public job feed for the static site: every saved active job from the private repo's latest data, with NOTHING derived
from a profile. The matcher is run with the repository's own fictional test profile only to read the postings in the same
way as the app; every profile-based field is then replaced by a neutral value. Usage: make_feed.py REPO JOBS_JSON OUT"""
import json, sys
from pathlib import Path
repo, jobs_file, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
sys.path.insert(0, str(repo))
from pipeline import web
res = web.Results(repo, profile_path=repo / "tests" / "fixtures" / "qual_profile_round4.toml", jobs_file=jobs_file)
data, err = res.get()
if err:
    sys.exit(err)
KEEP = ("key", "id", "title", "company", "source", "location", "url", "closing_date", "closing_text", "places",
        "employment", "salary", "department", "search")
jobs = []
for i, s in enumerate(sorted(data["jobs"], key=lambda s: (s["closing_date"] or "9999", s["title"]))):
    j = {k: s[k] for k in KEEP}
    j.update(tier="review", tier_text="", tier_reason="", relevance={"band": "", "score": 0, "themes": []},
             essential={k: 0 for k in ("met", "partial", "unclear", "no_evidence", "unmet")},
             assets={"met": 0, "partial": 0, "total": 0}, keyword_match=False, rank_relevance=i, rank_fit=i)
    jobs.append(j)
feed = {"made": data["made"], "today": data["today"], "closing_zone": data["closing_zone"], "count": len(jobs),
        "tiers": {"good": 0, "possible": 0, "review": len(jobs), "gaps": 0}, "profile_updated": "", "jobs": jobs,
        "sources": data["sources"], "locations": data["locations"], "public": True}
out.write_text(json.dumps(feed, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(len(jobs), "jobs written", out.stat().st_size, "bytes")
