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
# when the job data was really collected (the newest time a listed job was seen), not when this site was built
from pipeline.storage import read_json as _rj
_raw = (_rj(jobs_file, default=None) or {}).get("jobs", [])
seen = max((j.get("last_seen") or j.get("retrieved_at") or "" for j in _raw), default="")
feed = {"made": data["made"], "collected": seen[:10], "today": data["today"], "closing_zone": data["closing_zone"], "count": len(jobs),
        "tiers": {"good": 0, "possible": 0, "review": len(jobs), "gaps": 0}, "profile_updated": "", "jobs": jobs,
        "sources": data["sources"], "locations": data["locations"], "public": True}
out.write_text(json.dumps(feed, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(len(jobs), "jobs written", out.stat().st_size, "bytes")
# the posting text of each listed job, for the list view's details (public posting content, unchanged; loaded on demand)
from pipeline.storage import read_json
import re
# named recruiters' email addresses and phone numbers are left on the original posting, not copied to a public site
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE = re.compile(r"(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}")
def clean(t):
    return PHONE.sub("[phone number on the original posting]", EMAIL.sub("[email address on the original posting]", t))
raw = {j["job_key"]: j for j in (read_json(jobs_file, default=None) or {}).get("jobs", [])}
posts = {j["key"]: {"description": clean((raw.get(j["key"]) or {}).get("description") or ""), "unit": (raw.get(j["key"]) or {}).get("unit") or ""}
         for j in jobs}
po = out.with_name("postings.json")
po.write_text(json.dumps(posts, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(len(posts), "postings written", po.stat().st_size, "bytes")
