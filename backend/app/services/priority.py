"""
Deterministic 0-100 priority score. Every factor is normalised to [0,1] and the
weights are runtime-configurable, so the score is explainable line by line.
"""
from __future__ import annotations

import math
from datetime import datetime

from .geo import POI_WEIGHT, POIS, haversine_m

CATEGORY_SEVERITY = {"blocked_road": 0.85, "street_condition": 0.70, "sanitation": 0.60, "illegal_parking": 0.35}

DEFAULT_WEIGHTS = {
    "severity": 0.25, "recurrence": 0.25, "proximity": 0.15, "urgency": 0.15, "age": 0.10, "verification": 0.10,
}
VERIFICATION_VALUE = {"verified": 1.0, "inconclusive": 0.45, "text_only": 0.5, "mismatch": 0.15, "unverified": 0.4}

FACTOR_LABELS = {
    "severity": "Category severity", "recurrence": "Report recurrence", "proximity": "Critical infrastructure",
    "urgency": "Urgency language", "age": "Time open", "verification": "Evidence quality",
}


def band(score: float) -> str:
    if score >= 75:
        return "critical"
    if score >= 55:
        return "high"
    if score >= 35:
        return "medium"
    return "low"


def proximity_factor(lat: float, lon: float, decay_m: float = 300.0) -> tuple[float, dict | None]:
    best, best_poi = 0.0, None
    for p in POIS:
        d = haversine_m(lat, lon, p["lat"], p["lon"])
        v = POI_WEIGHT[p["kind"]] * math.exp(-d / decay_m)
        if v > best:
            best, best_poi = v, {**p, "distance_m": round(d, 1)}
    return round(best, 4), best_poi


def score_issue(*, category: str, report_count: int, lat: float, lon: float, first_reported_at: datetime,
                now: datetime, urgencies: list[float], verifications: list[str],
                weights: dict[str, float] | None = None, resolved: bool = False) -> dict:
    w = {**DEFAULT_WEIGHTS, **(weights or {})}
    total_w = sum(w.values()) or 1.0
    w = {k: v / total_w for k, v in w.items()}

    hours = max(0.0, (now - first_reported_at).total_seconds() / 3600)
    prox, poi = proximity_factor(lat, lon)
    factors = {
        "severity": CATEGORY_SEVERITY.get(category, 0.5),
        "recurrence": 1 - math.exp(-(report_count - 1) / 3.0),
        "proximity": prox,
        "urgency": max(urgencies) if urgencies else 0.0,
        "age": min(1.0, hours / 168.0) if not resolved else 0.0,
        "verification": (sum(VERIFICATION_VALUE.get(v, 0.4) for v in verifications) / len(verifications))
        if verifications else 0.4,
    }
    contrib = {k: round(100 * w[k] * v, 2) for k, v in factors.items()}
    score = round(min(100.0, sum(contrib.values())), 1)
    return {
        "score": score,
        "band": band(score),
        "factors": {k: {"value": round(v, 4), "weight": round(w[k], 4), "points": contrib[k],
                        "label": FACTOR_LABELS[k]} for k, v in factors.items()},
        "nearest_poi": poi,
    }
