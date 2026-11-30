from __future__ import annotations

from datetime import datetime

from .models import Issue, IssueEvent, Report
from .services.priority import band


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() + "Z" if dt else None


def report_out(r: Report) -> dict:
    return {
        "code": r.code, "channel": r.channel, "text": r.text, "image_url": r.image_path,
        "lat": r.lat, "lon": r.lon, "created_at": iso(r.created_at),
        "text_category": r.text_category, "text_confidence": r.text_confidence, "text_probs": r.text_probs,
        "vision_category": r.vision_category, "vision_confidence": r.vision_confidence,
        "detections": r.detections, "fused_category": r.fused_category, "fused_confidence": r.fused_confidence,
        "verification": r.verification, "urgency": r.urgency, "urgency_terms": r.urgency_terms,
        "merged": r.merged, "distance_to_issue_m": r.distance_to_issue_m, "timings_ms": r.timings_ms,
        "issue_code": r.issue.code if r.issue else None,
    }


def event_out(e: IssueEvent) -> dict:
    return {"kind": e.kind, "message": e.message, "actor": e.actor, "data": e.data, "created_at": iso(e.created_at)}


def issue_out(i: Issue, detail: bool = False) -> dict:
    cover = next((r.image_path for r in reversed(i.reports) if r.image_path), None)
    out = {
        "code": i.code, "category": i.category, "status": i.status, "title": i.title,
        "lat": i.lat, "lon": i.lon, "locality": i.locality, "zone": i.zone, "ward": i.ward,
        "department": i.department, "assignee": i.assignee, "report_count": i.report_count,
        "priority": i.priority, "band": band(i.priority), "verification": i.verification,
        "nearest_poi": i.nearest_poi, "cover_image": cover,
        "first_reported_at": iso(i.first_reported_at), "last_reported_at": iso(i.last_reported_at),
        "triaged_at": iso(i.triaged_at), "resolved_at": iso(i.resolved_at), "updated_at": iso(i.updated_at),
    }
    if detail:
        out["priority_factors"] = i.priority_factors
        out["reports"] = [report_out(r) for r in reversed(i.reports)]
        out["events"] = [event_out(e) for e in reversed(i.events)]
    return out
