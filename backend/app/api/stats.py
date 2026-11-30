from __future__ import annotations

import json
import statistics
from collections import Counter, defaultdict
from datetime import timedelta

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..config import get_settings
from ..db import get_db, is_postgres
from ..models import Issue, IssueEvent, Report, utcnow
from ..serializers import iso
from ..services.geo import DEPARTMENTS, LOCALITIES, POIS
from ..services.pipeline import CATEGORY_LABELS, CREWS
from ..services.priority import band

router = APIRouter(prefix="/api", tags=["analytics"])
OPEN = {"new", "triaged", "assigned", "in_progress"}


def _median(xs):
    return round(statistics.median(xs), 1) if xs else None


@router.get("/stats/overview")
def overview(db: Session = Depends(get_db), days: int = 30):
    now = utcnow()
    since = now - timedelta(days=days)
    issues = db.scalars(select(Issue)).all()
    reports = db.scalars(select(Report).where(Report.created_at >= since - timedelta(days=days))).all()
    cur = [r for r in reports if r.created_at >= since]
    prev = [r for r in reports if r.created_at < since]

    open_issues = [i for i in issues if i.status in OPEN]
    merged_cur = sum(r.merged for r in cur)
    merged_prev = sum(r.merged for r in prev)
    with_img = [r for r in cur if r.image_path]
    verified = sum(r.verification == "verified" for r in with_img)
    first_assign: dict = {}
    for e in db.scalars(select(IssueEvent).where(IssueEvent.kind == "assigned")
                        .order_by(IssueEvent.created_at)).all():
        first_assign.setdefault(e.issue_id, (e.created_at, e.actor))
    dispatch = [(first_assign[i.id][0] - i.first_reported_at).total_seconds() / 60
                for i in issues if i.id in first_assign and i.first_reported_at >= since]
    auto = sum(1 for i in issues if i.id in first_assign and i.first_reported_at >= since
               and first_assign[i.id][1] == "system")
    resolution = [(i.resolved_at - i.first_reported_at).total_seconds() / 3600
                  for i in issues if i.resolved_at and i.resolved_at >= since]
    breach = [i for i in open_issues if band(i.priority) in ("critical", "high")
              and (now - i.first_reported_at).total_seconds() > 72 * 3600]

    def daily(items, attr):
        c = Counter(getattr(x, attr).date().isoformat() for x in items if getattr(x, attr) and getattr(x, attr) >= since)
        return c

    rep_d, merged_d = daily(cur, "created_at"), daily([r for r in cur if r.merged], "created_at")
    new_d, res_d = daily(issues, "first_reported_at"), daily(issues, "resolved_at")
    photo_d = daily([r for r in cur if r.image_path], "created_at")
    ver_d = daily([r for r in cur if r.verification == "verified"], "created_at")
    series = []
    for k in range(days, -1, -1):
        d = (now - timedelta(days=k)).date().isoformat()
        series.append({"date": d, "reports": rep_d.get(d, 0), "merged": merged_d.get(d, 0),
                       "issues": new_d.get(d, 0), "resolved": res_d.get(d, 0),
                       "photos": photo_d.get(d, 0), "verified": ver_d.get(d, 0)})

    by_cat = []
    for c, label in CATEGORY_LABELS.items():
        ci = [i for i in open_issues if i.category == c]
        by_cat.append({"category": c, "label": label, "open": len(ci),
                       "reports": sum(r.fused_category == c for r in cur),
                       "avg_priority": round(sum(i.priority for i in ci) / len(ci), 1) if ci else 0})
    zones = defaultdict(list)
    for i in open_issues:
        zones[i.zone].append(i)
    by_zone = sorted([{"zone": z, "open": len(v), "critical": sum(band(i.priority) == "critical" for i in v),
                       "avg_priority": round(sum(i.priority for i in v) / len(v), 1)} for z, v in zones.items()],
                     key=lambda x: -x["open"])
    bands = Counter(band(i.priority) for i in open_issues)
    status = Counter(i.status for i in issues)

    heat = [[0] * 24 for _ in range(7)]
    for r in cur:
        heat[r.created_at.weekday()][r.created_at.hour] += 1

    events = db.scalars(select(IssueEvent).options(selectinload(IssueEvent.issue))
                        .order_by(IssueEvent.created_at.desc()).limit(14)).all()

    return {
        "generated_at": iso(now), "window_days": days,
        "kpis": {
            "open_issues": len(open_issues),
            "critical_open": bands.get("critical", 0),
            "reports": len(cur), "reports_prev": len(prev),
            "merged": merged_cur, "merged_prev": merged_prev,
            "dedup_rate": round(merged_cur / len(cur), 4) if cur else 0,
            "verification_rate": round(verified / len(with_img), 4) if with_img else None,
            "photo_rate": round(len(with_img) / len(cur), 4) if cur else 0,
            "median_dispatch_min": _median(dispatch),
            "auto_dispatch_rate": round(auto / len(dispatch), 4) if dispatch else None,
            "median_resolution_h": _median(resolution),
            "resolved": sum(1 for i in issues if i.resolved_at and i.resolved_at >= since),
            "sla_breaches": len(breach),
        },
        "series": series,
        "by_category": by_cat, "by_zone": by_zone,
        "bands": {b: bands.get(b, 0) for b in ("critical", "high", "medium", "low")},
        "status": {s: status.get(s, 0) for s in ("new", "triaged", "assigned", "in_progress", "resolved")},
        "heatmap": heat,
        "activity": [{"kind": e.kind, "message": e.message, "actor": e.actor, "created_at": iso(e.created_at),
                      "issue_code": e.issue.code, "issue_title": e.issue.title,
                      "category": e.issue.category} for e in events],
    }


def _read(path):
    try:
        return json.loads(path.read_text())
    except Exception:
        return None


@router.get("/models")
def models(request: Request, db: Session = Depends(get_db)):
    reg = request.app.state.registry
    art = get_settings().artifacts_dir
    recent = db.scalars(select(Report).order_by(Report.created_at.desc()).limit(300)).all()
    t_ms = [r.timings_ms.get("text", 0) for r in recent if r.timings_ms]
    v_ms = [r.timings_ms.get("vision", 0) for r in recent if r.timings_ms and r.image_path]
    tot = [r.timings_ms.get("total", 0) for r in recent if r.timings_ms]

    def pct(xs, p):
        if not xs:
            return None
        xs = sorted(xs)
        return round(xs[min(len(xs) - 1, int(p / 100 * len(xs)))], 1)

    cats = list(CATEGORY_LABELS)
    agree = [[0] * (len(cats) + 1) for _ in cats]  # last column = nothing detected
    for r in recent:
        if r.image_path:
            row = cats.index(r.text_category)
            col = cats.index(r.vision_category) if r.vision_category in cats else len(cats)
            agree[row][col] += 1
    return {
        "nlp": {"ready": reg.text.ready, "error": reg.text.error, "metrics": _read(art / "nlp" / "metrics.json")},
        "vision": {"ready": reg.vision.ready, "context_ready": reg.vision.context_ready, "error": reg.vision.error,
                   "metrics": _read(art / "vision" / "metrics.json")},
        "runtime": {
            "sample": len(recent),
            "text_ms": {"p50": pct(t_ms, 50), "p95": pct(t_ms, 95)},
            "vision_ms": {"p50": pct(v_ms, 50), "p95": pct(v_ms, 95)},
            "total_ms": {"p50": pct(tot, 50), "p95": pct(tot, 95)},
            "verification": dict(Counter(r.verification for r in recent)),
            "low_confidence": sum(r.text_confidence < 0.6 for r in recent),
        },
        "agreement": {"rows": cats, "cols": cats + ["none"], "matrix": agree},
    }


@router.get("/meta")
def meta():
    s = get_settings()
    return {
        "city": {"name": s.city_name, "center": list(s.city_center)},
        "categories": [{"key": k, "label": v, "department": DEPARTMENTS[k]} for k, v in CATEGORY_LABELS.items()],
        "crews": CREWS, "pois": POIS,
        "localities": [{"name": n, "lat": a, "lon": b, "zone": z} for n, a, b, z, _ in LOCALITIES],
        "database": "postgis" if is_postgres else "sqlite",
    }
