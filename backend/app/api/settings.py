from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..models import Issue, utcnow
from ..services import runtime_settings
from ..services.pipeline import rescore

router = APIRouter(prefix="/api/settings", tags=["settings"])


class SettingsPatch(BaseModel):
    cluster_radius_m: float | None = Field(None, ge=10, le=500)
    cluster_window_days: int | None = Field(None, ge=1, le=90)
    fusion_text_weight: float | None = Field(None, ge=0, le=1)
    vision_min_conf: float | None = Field(None, ge=0.05, le=0.9)
    verify_threshold: float | None = Field(None, ge=0.05, le=0.9)
    auto_assign: bool | None = None
    priority_weights: dict[str, float] | None = None


@router.get("")
def get_settings_(db: Session = Depends(get_db)):
    return runtime_settings.load(db)


@router.put("")
def put_settings(body: SettingsPatch, db: Session = Depends(get_db)):
    ops = runtime_settings.save(db, body.model_dump(exclude_none=True))
    rescored = 0
    if body.priority_weights is not None:
        now = utcnow()
        for issue in db.scalars(select(Issue).where(Issue.status != "resolved")
                                .options(selectinload(Issue.reports))).all():
            rescore(db, issue, ops, now)
            rescored += 1
        db.commit()
    return {**ops, "rescored": rescored}


@router.post("/reset")
def reset(db: Session = Depends(get_db)):
    return runtime_settings.save(db, runtime_settings.defaults())
