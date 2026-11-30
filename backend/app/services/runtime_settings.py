"""Operational settings persisted in the DB so supervisors can tune without a deploy."""
from __future__ import annotations

from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import Setting
from .priority import DEFAULT_WEIGHTS

KEY = "operations"


def defaults() -> dict:
    s = get_settings()
    return {
        "cluster_radius_m": s.cluster_radius_m,
        "cluster_window_days": 21,
        "fusion_text_weight": s.fusion_text_weight,
        "vision_min_conf": s.vision_min_conf,
        "verify_threshold": 0.3,
        "auto_assign": True,
        "priority_weights": dict(DEFAULT_WEIGHTS),
    }


def load(db: Session) -> dict:
    row = db.get(Setting, KEY)
    base = defaults()
    if row:
        base.update({k: v for k, v in row.value.items() if k in base})
        base["priority_weights"] = {**DEFAULT_WEIGHTS, **row.value.get("priority_weights", {})}
    return base


def save(db: Session, patch: dict) -> dict:
    current = load(db)
    for k, v in patch.items():
        if k == "priority_weights" and isinstance(v, dict):
            current["priority_weights"].update({pk: float(pv) for pk, pv in v.items() if pk in DEFAULT_WEIGHTS})
        elif k in current:
            current[k] = v
    row = db.get(Setting, KEY)
    if row:
        row.value = current
    else:
        db.add(Setting(key=KEY, value=current))
    db.commit()
    return current
