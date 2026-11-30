"""
Two detectors run on every photo:

  civic    YOLOv8n fine-tuned on pothole / road_crack / waste
  context  COCO-pretrained YOLOv8n; vehicles provide parking / obstruction evidence

Detections are mapped into category evidence that the fusion layer consumes.
"""
from __future__ import annotations

import logging
import threading
import time
from pathlib import Path

log = logging.getLogger("civicresolver.vision")

CIVIC_MAP = {"pothole": "street_condition", "road_crack": "street_condition", "waste": "sanitation"}
# COCO class -> {category: evidence weight}
CONTEXT_MAP = {
    "car": {"illegal_parking": 0.7, "blocked_road": 0.35},
    "truck": {"blocked_road": 0.6, "illegal_parking": 0.5},
    "bus": {"blocked_road": 0.5, "illegal_parking": 0.3},
    "motorcycle": {"illegal_parking": 0.65, "blocked_road": 0.2},
    "bicycle": {"illegal_parking": 0.35},
    "fire hydrant": {"illegal_parking": 0.2},
    "bottle": {"sanitation": 0.35},
    "cup": {"sanitation": 0.25},
    "suitcase": {"sanitation": 0.2},
    "potted plant": {"blocked_road": 0.15},
}


class VisionDetector:
    def __init__(self, civic_weights: Path, context_weights: Path, device: str = "auto"):
        self.civic_weights, self.context_weights = civic_weights, context_weights
        self.device_pref = device
        self._lock = threading.Lock()
        self.ready = False
        self.context_ready = False
        self.error: str | None = None

    def load(self) -> None:
        try:
            from ultralytics import YOLO
            import torch

            self.device = 0 if (self.device_pref in ("auto", "cuda") and torch.cuda.is_available()) else "cpu"
            self.civic = YOLO(str(self.civic_weights))
            self.ready = True
            if not self.context_weights.exists():
                # COCO base weights are not committed; Ultralytics fetches them on first use
                import shutil

                self.context_weights.parent.mkdir(parents=True, exist_ok=True)
                YOLO("yolov8n.pt")
                if Path("yolov8n.pt").exists():
                    shutil.move("yolov8n.pt", self.context_weights)
            if self.context_weights.exists():
                self.context = YOLO(str(self.context_weights))
                self.context_ready = True
            log.info("vision models loaded (context=%s)", self.context_ready)
        except Exception as exc:  # pragma: no cover
            self.error = f"{type(exc).__name__}: {exc}"
            log.exception("vision model failed to load")

    def detect(self, image_path: Path, min_conf: float = 0.25) -> dict:
        if not self.ready:
            raise RuntimeError(f"vision model unavailable: {self.error}")
        t0 = time.perf_counter()
        dets: list[dict] = []
        with self._lock:
            r = self.civic.predict(str(image_path), conf=min_conf, imgsz=416, device=self.device, verbose=False)[0]
            h, w = r.orig_shape
            for b in r.boxes:
                cls = r.names[int(b.cls)]
                x0, y0, x1, y1 = b.xyxy[0].tolist()
                dets.append({"label": cls, "source": "civic", "conf": round(float(b.conf), 3),
                             "box": [round(x0 / w, 4), round(y0 / h, 4), round(x1 / w, 4), round(y1 / h, 4)],
                             "category": CIVIC_MAP.get(cls)})
            if self.context_ready:
                r2 = self.context.predict(str(image_path), conf=max(min_conf, 0.35), imgsz=640,
                                          device=self.device, verbose=False)[0]
                for b in r2.boxes:
                    cls = r2.names[int(b.cls)]
                    if cls not in CONTEXT_MAP:
                        continue
                    x0, y0, x1, y1 = b.xyxy[0].tolist()
                    top = max(CONTEXT_MAP[cls], key=CONTEXT_MAP[cls].get)
                    dets.append({"label": cls, "source": "context", "conf": round(float(b.conf), 3),
                                 "box": [round(x0 / w, 4), round(y0 / h, 4), round(x1 / w, 4), round(y1 / h, 4)],
                                 "category": top})
        evidence: dict[str, float] = {}
        for d in dets:
            weights = {d["category"]: 1.0} if d["source"] == "civic" else CONTEXT_MAP[d["label"]]
            for cat, wt in weights.items():
                if cat:
                    evidence[cat] = max(evidence.get(cat, 0.0), round(d["conf"] * wt, 4))
        top = max(evidence, key=evidence.get) if evidence else None
        return {"detections": sorted(dets, key=lambda d: -d["conf"]), "evidence": evidence,
                "category": top, "confidence": evidence.get(top) if top else None,
                "ms": round((time.perf_counter() - t0) * 1000, 1)}
