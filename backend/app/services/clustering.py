"""
Spatial aggregation: attach a report to an open issue of the same category within
the cluster radius, otherwise open a new master issue.

PostgreSQL + PostGIS: ST_DWithin on geography (metres, GiST indexed).
SQLite (local dev):   bounding-box prefilter in SQL, exact haversine in Python.
"""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..db import is_postgres
from ..models import Issue
from .geo import bbox, haversine_m

OPEN_STATES = ("new", "triaged", "assigned", "in_progress")


def find_match(db: Session, *, lat: float, lon: float, category: str, radius_m: float,
               window_days: int, now: datetime) -> tuple[Issue | None, float | None]:
    since = now - timedelta(days=window_days)
    if is_postgres:
        row = db.execute(text(
            """
            SELECT id, ST_Distance(ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography,
                                   ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography) AS d
            FROM issues
            WHERE category = :cat AND status = ANY(:states) AND last_reported_at >= :since
              AND ST_DWithin(ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography,
                             ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, :r)
            ORDER BY d LIMIT 1
            """), {"lat": lat, "lon": lon, "cat": category, "states": list(OPEN_STATES), "since": since,
                   "r": radius_m}).first()
        return (db.get(Issue, row.id), float(row.d)) if row else (None, None)

    la0, la1, lo0, lo1 = bbox(lat, lon, radius_m)
    candidates = db.scalars(
        select(Issue).where(
            Issue.category == category, Issue.status.in_(OPEN_STATES), Issue.last_reported_at >= since,
            Issue.lat.between(la0, la1), Issue.lon.between(lo0, lo1),
        )
    ).all()
    best, best_d = None, None
    for c in candidates:
        d = haversine_m(lat, lon, c.lat, c.lon)
        if d <= radius_m and (best_d is None or d < best_d):
            best, best_d = c, d
    return best, best_d
