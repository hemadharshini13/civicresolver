from __future__ import annotations

import json
import logging
import re
import threading
import time
from pathlib import Path

log = logging.getLogger("civicresolver.nlp")

# deterministic urgency lexicon; weights are tuned by operations, not learned
URGENCY_TERMS: dict[str, float] = {
    r"\binjur\w*": 1.0, r"\baccident\w*": 0.9, r"\bambulance\b": 0.9, r"\bfell\b|\bfallen into\b": 0.7,
    r"\bchild\w*|\bkids?\b": 0.55, r"\bschool\b": 0.4, r"\bhospital\b": 0.6, r"\bdanger\w*": 0.6,
    r"\brisky\b|\brisk\b": 0.45, r"\bnight\b": 0.3, r"\bflood\w*|knee[- ]deep": 0.6,
    r"\bsewage\b": 0.35, r"\bsick\b|\bdisease\b|\bhealth hazard\b": 0.5, r"\bstuck\b": 0.4,
    r"\bblocked\b": 0.3, r"\burgent\w*|\basap\b|\bimmediate\w*": 0.35, r"\bfire\b|\bburning\b": 0.55,
}


def urgency_score(text: str) -> tuple[float, list[str]]:
    t = text.lower()
    hits: list[tuple[str, float]] = []
    for pat, w in URGENCY_TERMS.items():
        m = re.search(pat, t)
        if m:
            hits.append((m.group(0), w))
    if not hits:
        return 0.0, []
    ws = sorted((w for _, w in hits), reverse=True)
    # noisy-or so many weak cues don't saturate as fast as one strong cue
    score = 1.0
    for w in ws[:4]:
        score *= 1 - w
    return round(1 - score, 3), [h for h, _ in hits]


class TextClassifier:
    def __init__(self, model_dir: Path, device: str = "auto"):
        self.model_dir = model_dir
        self.device_pref = device
        self._lock = threading.Lock()
        self.ready = False
        self.labels: list[str] = []
        self.error: str | None = None

    def load(self) -> None:
        try:
            import torch
            from transformers import AutoModelForSequenceClassification, AutoTokenizer

            self.torch = torch
            self.device = "cuda" if (self.device_pref == "auto" and torch.cuda.is_available()) else (
                "cpu" if self.device_pref == "auto" else self.device_pref)
            self.tok = AutoTokenizer.from_pretrained(self.model_dir)
            dtype = torch.float16 if self.device == "cuda" else torch.float32
            self.model = AutoModelForSequenceClassification.from_pretrained(self.model_dir, dtype=dtype)
            self.model.to(self.device).eval()
            self.labels = json.loads((self.model_dir / "labels.json").read_text())["labels"]
            self.ready = True
            log.info("text model loaded on %s", self.device)
        except Exception as exc:  # pragma: no cover - surfaced on /api/health
            self.error = f"{type(exc).__name__}: {exc}"
            log.exception("text model failed to load")

    def predict(self, text: str) -> dict:
        if not self.ready:
            raise RuntimeError(f"text model unavailable: {self.error}")
        t0 = time.perf_counter()
        with self._lock, self.torch.no_grad():
            enc = self.tok(text, return_tensors="pt", truncation=True, max_length=96).to(self.device)
            probs = self.torch.softmax(self.model(**enc).logits.float(), -1)[0].cpu().tolist()
        p = {lbl: round(v, 4) for lbl, v in zip(self.labels, probs)}
        top = max(p, key=p.get)
        return {"category": top, "confidence": p[top], "probs": p, "ms": round((time.perf_counter() - t0) * 1000, 1)}
