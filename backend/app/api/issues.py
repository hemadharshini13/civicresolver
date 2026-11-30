from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..models import Issue, IssueEvent, utcnow
from ..serializers import issue_out
from ..services import runtime_settings
from ..services.pipeline import rescore

router = APIRouter(prefix="/api/issues", tags=["issues"])

Status = Literal["new", "triaged", "assigned", "in_progress", "resolved", "rejected"]
SORTS = {
    "priority": Issue.priority.desc(), "recent": Issue.last_reported_at.desc(),
    "reports": Issue.report_count.desc(), "oldest": Issue.first_reported_at.asc(),
}


@router.get("")
def list_issues(
    db: Session = Depends(get_db),
    status: str | None = Query(None, description="comma separated; 'open' = all unresolved"),
    category: str | None = None,
    zone: str | None = None,
    band: str | None = None,
    q: str | None = None,
    sort: str = "priority",
    limit: int = Query(200, le=1000),
    offset: int = 0,
):
    stmt = select(Issue).options(selectinload(Issue.reports))
    if status:
        states = status.split(",")
        if "open" in states:
            states = [s for s in states if s != "open"] + ["new", "triaged", "assigned", "in_progress"]
        stmt = stmt.where(Issue.status.in_(states))
    if category:
        stmt = stmt.where(Issue.category.in_(category.split(",")))
    if zone:
        stmt = stmt.where(Issue.zone.in_(zone.split(",")))
    if band:
        ranges = {"critical": (75, 101), "high": (55, 75), "medium": (35, 55), "low": (0, 35)}
        stmt = stmt.where(or_(*[Issue.priority.between(ranges[b][0], ranges[b][1] - 0.001)
                                for b in band.split(",") if b in ranges]))
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(Issue.title).like(like), func.lower(Issue.locality).like(like),
                              func.lower(Issue.code).like(like)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = db.scalars(stmt.order_by(SORTS.get(sort, SORTS["priority"])).offset(offset).limit(limit)).all()
    return {"total": total, "items": [issue_out(i) for i in rows]}


@router.get("/{code}")
def get_issue(code: str, db: Session = Depends(get_db)):
    issue = db.scalar(select(Issue).where(Issue.code == code)
                      .options(selectinload(Issue.reports), selectinload(Issue.events)))
    if not issue:
        raise HTTPException(404, "Issue not found")
    return issue_out(issue, detail=True)


class IssuePatch(BaseModel):
    status: Status | None = None
    assignee: str | None = None
    note: str | None = Field(None, max_length=240)
    actor: str = "Operations Desk"


@router.patch("/{code}")
def update_issue(code: str, body: IssuePatch, db: Session = Depends(get_db)):
    issue = db.scalar(select(Issue).where(Issue.code == code)
                      .options(selectinload(Issue.reports), selectinload(Issue.events)))
    if not issue:
        raise HTTPException(404, "Issue not found")
    now = utcnow()
    if body.assignee is not None and body.assignee != issue.assignee:
        issue.assignee = body.assignee or None
        db.add(IssueEvent(issue_id=issue.id, kind="assigned", actor=body.actor, created_at=now,
                          message=f"Assigned to {body.assignee}" if body.assignee else "Unassigned"))
        if body.assignee and issue.status in ("new", "triaged") and not body.status:
            body.status = "assigned"
    if body.status and body.status != issue.status:
        prev = issue.status
        issue.status = body.status
        if body.status == "resolved":
            issue.resolved_at = now
        elif prev == "resolved":
            issue.resolved_at = None
        if body.status != "new" and not issue.triaged_at:
            issue.triaged_at = now
        db.add(IssueEvent(issue_id=issue.id, kind="status", actor=body.actor, created_at=now,
                          message=f"Status {prev.replace('_', ' ')} to {body.status.replace('_', ' ')}",
                          data={"from": prev, "to": body.status}))
    if body.note:
        db.add(IssueEvent(issue_id=issue.id, kind="note", actor=body.actor, message=body.note, created_at=now))
    rescore(db, issue, runtime_settings.load(db), now)
    db.commit()
    db.refresh(issue)
    return issue_out(issue, detail=True)
