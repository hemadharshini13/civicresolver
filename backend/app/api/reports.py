from __future__ import annotations

import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..config import get_settings
from ..db import get_db
from ..models import Report
from ..serializers import issue_out, report_out
from ..services.pipeline import ingest

router = APIRouter(prefix="/api/reports", tags=["reports"])
ALLOWED = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
MAX_BYTES = 8 * 1024 * 1024


async def _store(upload: UploadFile | None) -> tuple[Path | None, str | None]:
    if upload is None or not upload.filename:
        return None, None
    if upload.content_type not in ALLOWED:
        raise HTTPException(415, "Photo must be JPEG, PNG or WebP")
    data = await upload.read()
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "Photo exceeds 8 MB")
    name = f"{uuid.uuid4().hex[:16]}{ALLOWED[upload.content_type]}"
    path = get_settings().media_dir / name
    path.write_bytes(data)
    return path, f"/media/{name}"


@router.post("")
async def create_report(
    request: Request,
    text: str = Form(..., min_length=8, max_length=1000),
    lat: float = Form(..., ge=-90, le=90),
    lon: float = Form(..., ge=-180, le=180),
    channel: str = Form("web"),
    dry_run: bool = Form(False),
    image: UploadFile | None = File(None),
    db: Session = Depends(get_db),
):
    reg = request.app.state.registry
    if not reg.text.ready:
        raise HTTPException(503, "Text model is not loaded. Train it with ml/text/train_nlp.py")
    path, url = await _store(image)
    try:
        res = ingest(db, reg, text=text.strip(), lat=lat, lon=lon, image_path=path, image_url=url,
                     channel=channel, dry_run=dry_run)
    finally:
        if dry_run and path:
            path.unlink(missing_ok=True)
    if dry_run:
        return res
    db.refresh(res["issue"], ["reports", "events"])
    return {"analysis": res["analysis"], "report": report_out(res["report"]),
            "issue": issue_out(res["issue"], detail=True), "created": res["created"],
            "distance_m": res["distance_m"], "priority": res["priority"]}


@router.get("")
def list_reports(db: Session = Depends(get_db), limit: int = 50, verification: str | None = None):
    stmt = select(Report).options(selectinload(Report.issue)).order_by(Report.created_at.desc()).limit(limit)
    if verification:
        stmt = stmt.where(Report.verification.in_(verification.split(",")))
    return [report_out(r) for r in db.scalars(stmt).all()]
