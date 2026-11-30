"""Late fusion of text probabilities and visual evidence + cross-verification verdict."""
from __future__ import annotations

# verdicts
VERIFIED = "verified"          # photo shows what the text describes
MISMATCH = "mismatch"          # photo strongly shows something else
INCONCLUSIVE = "inconclusive"  # photo attached but nothing relevant detected
TEXT_ONLY = "text_only"        # no photo


def fuse(text: dict, vision: dict | None, text_weight: float = 0.65, verify_threshold: float = 0.3) -> dict:
    probs: dict[str, float] = text["probs"]
    if vision is None:
        return {"category": text["category"], "confidence": text["confidence"], "verification": TEXT_ONLY,
                "agreement": None, "scores": probs, "needs_review": text["confidence"] < 0.75}

    ev: dict[str, float] = vision.get("evidence") or {}
    if not ev:
        return {"category": text["category"], "confidence": round(text["confidence"] * 0.95, 4),
                "verification": INCONCLUSIVE, "agreement": 0.0, "scores": probs,
                "needs_review": text["confidence"] < 0.75}

    vw = 1 - text_weight
    scores = {c: round(text_weight * p + vw * ev.get(c, 0.0), 4) for c, p in probs.items()}
    total = sum(scores.values()) or 1.0
    scores = {c: round(v / total, 4) for c, v in scores.items()}
    category = max(scores, key=scores.get)
    agreement = ev.get(text["category"], 0.0)
    vis_top, vis_conf = vision["category"], vision["confidence"] or 0.0

    if agreement >= verify_threshold:
        verdict = VERIFIED
    elif vis_top != text["category"] and vis_conf >= 0.35 and agreement < 0.15:
        verdict = MISMATCH
    else:
        verdict = INCONCLUSIVE
    return {"category": category, "confidence": scores[category], "verification": verdict,
            "agreement": round(agreement, 4), "scores": scores,
            "needs_review": verdict == MISMATCH or scores[category] < 0.6}
