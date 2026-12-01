"""
Two detectors run on every photo:

  civic    YOLOv8n fine-tuned on pothole / road_crack / waste
  context  COCO-pretrained YOLOv8n; vehicles provide parking / obstruction evidence

Detections are mapped into category evidence that the fusion layer consumes.

Runtimes
  torch  Ultralytics on CUDA/CPU (local development, training machine)
  onnx   onnxruntime CPU with NumPy pre/post-processing (production; no PyTorch)
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time
from pathlib import Path

import numpy as np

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

# (label, confidence, [x0, y0, x1, y1] normalised to the original image)
Det = tuple[str, float, list[float]]


def torch_available() -> bool:
    try:
        import torch  # noqa: F401
        import ultralytics  # noqa: F401
        return True
    except ImportError:
        return False


class _TorchYolo:
    def __init__(self, weights: Path, device):
        from ultralytics import YOLO

        self.model, self.device = YOLO(str(weights)), device

    def predict(self, path: Path, conf: float, imgsz: int) -> list[Det]:
        r = self.model.predict(str(path), conf=conf, imgsz=imgsz, device=self.device, verbose=False)[0]
        h, w = r.orig_shape
        out = []
        for b in r.boxes:
            x0, y0, x1, y1 = b.xyxy[0].tolist()
            out.append((r.names[int(b.cls)], float(b.conf), [x0 / w, y0 / h, x1 / w, y1 / h]))
        return out


def _nms(boxes: np.ndarray, scores: np.ndarray, iou: float) -> list[int]:
    order = scores.argsort()[::-1]
    keep: list[int] = []
    area = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
    while order.size:
        i = int(order[0])
        keep.append(i)
        xx0 = np.maximum(boxes[i, 0], boxes[order[1:], 0])
        yy0 = np.maximum(boxes[i, 1], boxes[order[1:], 1])
        xx1 = np.minimum(boxes[i, 2], boxes[order[1:], 2])
        yy1 = np.minimum(boxes[i, 3], boxes[order[1:], 3])
        inter = np.clip(xx1 - xx0, 0, None) * np.clip(yy1 - yy0, 0, None)
        ovr = inter / (area[i] + area[order[1:]] - inter + 1e-9)
        order = order[1:][ovr <= iou]
    return keep


class _OnnxYolo:
    """YOLOv8 ONNX head: output (1, 4 + classes, anchors), boxes as cx, cy, w, h in input pixels."""

    def __init__(self, weights: Path):
        import onnxruntime as ort

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = int(os.getenv("CR_THREADS", "1"))
        self.sess = ort.InferenceSession(str(weights), opts, providers=["CPUExecutionProvider"])
        self.input = self.sess.get_inputs()[0]
        self.size = int(self.input.shape[2])
        self.names = {int(k): v for k, v in json.loads(weights.with_suffix(".names.json").read_text()).items()}

    def predict(self, path: Path, conf: float, imgsz: int) -> list[Det]:
        from PIL import Image

        img = Image.open(path).convert("RGB")
        w, h = img.size
        s = self.size
        r = min(s / w, s / h)
        nw, nh = round(w * r), round(h * r)
        px, py = (s - nw) / 2, (s - nh) / 2
        canvas = Image.new("RGB", (s, s), (114, 114, 114))
        canvas.paste(img.resize((nw, nh), Image.BILINEAR), (round(px - 0.1), round(py - 0.1)))
        x = (np.asarray(canvas, dtype=np.float32) / 255.0).transpose(2, 0, 1)[None]

        pred = self.sess.run(None, {self.input.name: x})[0][0].T  # (anchors, 4 + classes)
        cls_scores = pred[:, 4:]
        cls = cls_scores.argmax(1)
        score = cls_scores[np.arange(len(cls)), cls]
        m = score >= conf
        if not m.any():
            return []
        b, score, cls = pred[m, :4], score[m], cls[m]
        xyxy = np.stack([b[:, 0] - b[:, 2] / 2, b[:, 1] - b[:, 3] / 2,
                         b[:, 0] + b[:, 2] / 2, b[:, 1] + b[:, 3] / 2], 1)
        xyxy[:, [0, 2]] = ((xyxy[:, [0, 2]] - px) / r).clip(0, w)
        xyxy[:, [1, 3]] = ((xyxy[:, [1, 3]] - py) / r).clip(0, h)
        out: list[Det] = []
        for c in np.unique(cls):  # class-wise NMS, as Ultralytics does
            idx = np.where(cls == c)[0]
            for k in _nms(xyxy[idx], score[idx], 0.45)[:50]:
                j = idx[k]
                x0, y0, x1, y1 = xyxy[j].tolist()
                out.append((self.names[int(c)], float(score[j]), [x0 / w, y0 / h, x1 / w, y1 / h]))
        return out


class VisionDetector:
    def __init__(self, civic_weights: Path, context_weights: Path, device: str = "auto", runtime: str = "auto"):
        self.civic_weights, self.context_weights = civic_weights, context_weights
        self.device_pref, self.runtime_pref = device, runtime
        self._lock = threading.Lock()
        self.ready = False
        self.context_ready = False
        self.runtime = "none"
        self.error: str | None = None

    def load(self) -> None:
        try:
            use_torch = self.runtime_pref == "torch" or (
                self.runtime_pref == "auto" and torch_available() and self.civic_weights.exists())
            if use_torch:
                import torch

                device = 0 if (self.device_pref in ("auto", "cuda") and torch.cuda.is_available()) else "cpu"
                self.civic = _TorchYolo(self.civic_weights, device)
                if self.context_weights.exists():
                    self.context = _TorchYolo(self.context_weights, device)
                    self.context_ready = True
                self.runtime = "torch"
            else:
                self.civic = _OnnxYolo(self.civic_weights.with_suffix(".onnx"))
                ctx = self.context_weights.with_suffix(".onnx")
                if ctx.exists():
                    self.context = _OnnxYolo(ctx)
                    self.context_ready = True
                self.runtime = "onnx"
            self.ready = True
            log.info("vision models loaded (runtime=%s, context=%s)", self.runtime, self.context_ready)
        except Exception as exc:  # pragma: no cover
            self.error = f"{type(exc).__name__}: {exc}"
            log.exception("vision model failed to load")

    def detect(self, image_path: Path, min_conf: float = 0.25) -> dict:
        if not self.ready:
            raise RuntimeError(f"vision model unavailable: {self.error}")
        t0 = time.perf_counter()
        dets: list[dict] = []
        with self._lock:
            for label, conf, box in self.civic.predict(image_path, min_conf, 416):
                dets.append({"label": label, "source": "civic", "conf": round(conf, 3),
                             "box": [round(v, 4) for v in box], "category": CIVIC_MAP.get(label)})
            if self.context_ready:
                for label, conf, box in self.context.predict(image_path, max(min_conf, 0.35), 416):
                    if label not in CONTEXT_MAP:
                        continue
                    top = max(CONTEXT_MAP[label], key=CONTEXT_MAP[label].get)
                    dets.append({"label": label, "source": "context", "conf": round(conf, 3),
                                 "box": [round(v, 4) for v in box], "category": top})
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
