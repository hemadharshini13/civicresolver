"""
Demo bootstrap for ephemeral hosts (Render free tier wipes the disk on restart).

If the SQLite database is missing or empty, copy the bundled snapshot
(backend/snapshot/demo.db), then shift every timestamp forward by the time
elapsed since the snapshot was generated, so "reported 2 h ago" stays true.
Demo photos are staged from ml/data/demo into the media folder.
"""
from __future__ import annotations

import logging
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path

from sqlalchemy import DateTime, inspect

from .config import BACKEND_DIR, PROJECT_DIR, get_settings

log = logging.getLogger("civicresolver.bootstrap")
SNAPSHOT = BACKEND_DIR / "snapshot" / "demo.db"
DEMO_PHOTOS = PROJECT_DIR / "ml" / "data" / "demo"


def _db_path() -> Path | None:
    url = get_settings().database_url
    return Path(url.removeprefix("sqlite:///")) if url.startswith("sqlite:///") else None


def _has_data(path) -> bool:
    if not path.exists():
        return False
    try:
        with sqlite3.connect(path) as c:
            return c.execute("SELECT COUNT(*) FROM issues").fetchone()[0] > 0
    except sqlite3.Error:
        return False


def stage_photos() -> None:
    dst = get_settings().media_dir / "seed"
    dst.mkdir(parents=True, exist_ok=True)
    for p in DEMO_PHOTOS.glob("*/*.jpg"):
        if not (dst / p.name).exists():
            shutil.copy(p, dst / p.name)


def restore_snapshot_if_empty() -> None:
    path = _db_path()
    if path is None or not SNAPSHOT.exists():
        return
    stage_photos()
    if _has_data(path):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(SNAPSHOT, path)
    shift_timestamps()
    log.info("demo snapshot restored to %s", path)


def shift_timestamps() -> None:
    from .db import SessionLocal
    from .models import Issue, IssueEvent, Report, Setting, utcnow

    db = SessionLocal()
    try:
        meta = db.get(Setting, "snapshot")
        if not meta:
            return
        generated = datetime.fromisoformat(meta.value["generated_at"])
        delta = utcnow() - generated
        if delta.total_seconds() < 60:
            return
        for model in (Issue, Report, IssueEvent, Setting):
            cols = [c.key for c in inspect(model).columns if isinstance(c.type, DateTime)]
            for row in db.query(model).all():
                for c in cols:
                    v = getattr(row, c)
                    if v is not None:
                        setattr(row, c, v + delta)
        meta.value = {**meta.value, "generated_at": utcnow().isoformat()}
        db.commit()
        log.info("shifted demo timestamps by %s", delta)
    finally:
        db.close()
