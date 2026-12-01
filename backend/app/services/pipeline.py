from __future__ import annotations

import re
import time
from datetime import datetime
from pathlib import Path

from sqlalchemy.orm import Session

from ..models import Issue, IssueEvent, Report, utcnow
from . import runtime_settings
from .clustering import find_match
from .fusion import fuse
from .geo import DEPARTMENTS, locate
from .nlp import TextClassifier, urgency_score
from .priority import score_issue
from .vision import VisionDetector

CATEGORY_LABELS = {
    "street_condition": "Street Condition", "sanitation": "Waste & Sanitation",
    "illegal_parking": "Illegal Parking", "blocked_road": "Blocked Road",
}
TITLE_RULES = [
    (r"pot ?hole|crater|\bpit\b|dip in the road", "Pothole"),
    (r"manhole", "Damaged manhole"),
    (r"crack|broken road|uneven|peel|crumbl|damaged", "Damaged road surface"),
    (r"speed (breaker|hump)", "Damaged speed breaker"),
    (r"overflow\w* (bin|dustbin)|bin\w* (is )?(full|overflow)", "Overflowing bin"),
    (r"sewage|drain", "Drain / sewage overflow"),
    (r"dump", "Illegal dumping"),
    (r"dead (dog|animal)|carcass", "Dead animal"),
    (r"burn", "Waste burning"),
    (r"garbage|trash|waste|rubbish", "Garbage not cleared"),
    (r"abandon", "Abandoned vehicle"),
    (r"gate|driveway", "Vehicle blocking access"),
    (r"footpath|pavement", "Footpath parking"),
    (r"no parking|double park|both sides|park", "Illegal parking"),
    (r"tree|branch", "Fallen tree"),
    (r"debris|sand|jelly|construction|mud heap", "Construction debris"),
    (r"trench|dug|digging|ugd|pipeline", "Open trench"),
    (r"water ?logg|flood|knee|subway|underpass", "Waterlogging"),
    (r"encroach|vendor|pandal", "Road encroachment"),
]
CREWS = {
    "street_condition": ["Roads Crew R-02", "Roads Crew R-05", "Roads Crew R-09"],
    "sanitation": ["SWM Team 04", "SWM Team 11", "SWM Team 17"],
    "illegal_parking": ["Traffic Unit T-3", "Traffic Unit T-7"],
    "blocked_road": ["PWD Rapid Unit 1", "PWD Rapid Unit 2"],
}


def make_title(text: str, category: str) -> str:
    t = text.lower()
    for pat, title in TITLE_RULES:
        if re.search(pat, t):
            return title
    return CATEGORY_LABELS.get(category, "Civic issue")


class Registry:
    """Holds loaded models; created once at startup."""

    def __init__(self, artifacts: Path, device: str = "auto", runtime: str = "auto"):
        self.text = TextClassifier(artifacts / "nlp", device, runtime)
        self.vision = VisionDetector(artifacts / "vision" / "civic_yolov8n.pt",
                                     artifacts / "vision" / "base" / "yolov8n.pt", device, runtime)

    def load(self) -> None:
        self.text.load()
        self.vision.load()
        self.warmup()

    def warmup(self) -> None:
        """First CUDA call compiles kernels (~1 s); pay it at startup, not on a citizen's request."""
        import tempfile

        if self.text.ready:
            self.text.predict("warmup request for the text model")
        if self.vision.ready:
            from PIL import Image

            with tempfile.TemporaryDirectory() as d:
                img = Path(d) / "warmup.jpg"
                Image.new("RGB", (416, 416), (90, 90, 90)).save(img)
                self.vision.detect(img)


def analyze(reg: Registry, text: str, image_path: Path | None, ops: dict) -> dict:
    t0 = time.perf_counter()
    tx = reg.text.predict(text)
    vi = None
    if image_path is not None and reg.vision.ready:
        vi = reg.vision.detect(image_path, ops["vision_min_conf"])
    fu = fuse(tx, vi, ops["fusion_text_weight"], ops["verify_threshold"])
    urg, terms = urgency_score(text)
    return {"text": tx, "vision": vi, "fusion": fu, "urgency": {"score": urg, "terms": terms},
            "timings_ms": {"text": tx["ms"], "vision": vi["ms"] if vi else 0.0,
                           "total": round((time.perf_counter() - t0) * 1000, 1)}}


def rescore(db: Session, issue: Issue, ops: dict, now: datetime | None = None) -> dict:
    now = now or utcnow()
    reports = issue.reports
    res = score_issue(
        category=issue.category, report_count=issue.report_count, lat=issue.lat, lon=issue.lon,
        first_reported_at=issue.first_reported_at, now=now,
        urgencies=[r.urgency for r in reports], verifications=[r.verification for r in reports],
        weights=ops["priority_weights"], resolved=issue.status == "resolved",
    )
    issue.priority = res["score"]
    issue.priority_factors = res["factors"]
    issue.nearest_poi = res["nearest_poi"]
    vs = {r.verification for r in reports}
    issue.verification = ("verified" if "verified" in vs else "mismatch" if "mismatch" in vs
                          else "text_only" if vs == {"text_only"} else "inconclusive")
    return res


def ingest(db: Session, reg: Registry, *, text: str, lat: float, lon: float, image_path: Path | None,
           image_url: str | None, channel: str = "web", now: datetime | None = None,
           dry_run: bool = False) -> dict:
    ops = runtime_settings.load(db)
    now = now or utcnow()
    a = analyze(reg, text, image_path, ops)
    fu = a["fusion"]
    category = fu["category"]
    match, dist = find_match(db, lat=lat, lon=lon, category=category, radius_m=ops["cluster_radius_m"],
                             window_days=ops["cluster_window_days"], now=now)
    if dry_run:
        return {"analysis": a, "match": {"issue_code": match.code if match else None,
                                         "distance_m": round(dist, 1) if dist is not None else None}}

    loc = locate(lat, lon)
    created = match is None
    if created:
        issue = Issue(code="pending", category=category, title=make_title(text, category), lat=lat, lon=lon,
                      locality=loc["locality"], zone=loc["zone"], ward=loc["ward"],
                      department=DEPARTMENTS[category], report_count=0,
                      first_reported_at=now, last_reported_at=now, updated_at=now)
        db.add(issue)
        db.flush()
        issue.code = f"CR-{10400 + issue.id:05d}"
        db.add(IssueEvent(issue_id=issue.id, kind="created", message="Issue opened from citizen report",
                          created_at=now))
    else:
        issue = match

    report = Report(
        code="pending", issue_id=issue.id, channel=channel, text=text, image_path=image_url, lat=lat, lon=lon,
        text_category=a["text"]["category"], text_confidence=a["text"]["confidence"], text_probs=a["text"]["probs"],
        vision_category=a["vision"]["category"] if a["vision"] else None,
        vision_confidence=a["vision"]["confidence"] if a["vision"] else None,
        detections=a["vision"]["detections"] if a["vision"] else [],
        fused_category=category, fused_confidence=fu["confidence"], verification=fu["verification"],
        urgency=a["urgency"]["score"], urgency_terms=a["urgency"]["terms"], merged=not created,
        distance_to_issue_m=round(dist, 1) if dist is not None else None, timings_ms=a["timings_ms"],
        created_at=now,
    )
    db.add(report)
    db.flush()
    report.code = f"RP-{88000 + report.id:06d}"

    # running centroid keeps the master pin at the centre of the evidence
    n = issue.report_count
    issue.lat = (issue.lat * n + lat) / (n + 1) if n else lat
    issue.lon = (issue.lon * n + lon) / (n + 1) if n else lon
    issue.report_count = n + 1
    issue.last_reported_at = max(issue.last_reported_at, now)
    issue.updated_at = now
    db.refresh(issue, ["reports"])

    prev = issue.priority
    res = rescore(db, issue, ops, now)
    if not created:
        db.add(IssueEvent(issue_id=issue.id, kind="merged",
                          message=f"{report.code} merged ({dist:.0f} m from centre)",
                          data={"report": report.code, "priority_from": prev, "priority_to": res["score"]},
                          created_at=now))

    if created and not fu["needs_review"]:
        issue.status, issue.triaged_at = "triaged", now
        db.add(IssueEvent(issue_id=issue.id, kind="status", message="Auto-triaged by pipeline",
                          data={"to": "triaged"}, created_at=now))
    if ops["auto_assign"] and issue.status == "triaged" and res["band"] in ("critical", "high"):
        crews = CREWS[issue.category]
        issue.assignee = crews[issue.id % len(crews)]
        issue.status = "assigned"
        db.add(IssueEvent(issue_id=issue.id, kind="assigned", message=f"Auto-assigned to {issue.assignee}",
                          data={"to": issue.assignee, "band": res["band"]}, created_at=now))
    db.commit()
    return {"analysis": a, "report": report, "issue": issue, "created": created,
            "distance_m": round(dist, 1) if dist is not None else None, "priority": res}
