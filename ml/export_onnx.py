"""
Export the trained models to ONNX for CPU serving (no PyTorch at runtime).

    python ml/export_onnx.py

  ml/artifacts/nlp/model.int8.onnx            DistilBERT, dynamic int8 quantisation
  ml/artifacts/vision/civic_yolov8n.onnx      fine-tuned detector, 416 px
  ml/artifacts/vision/base/yolov8n.onnx       COCO context detector, 416 px

The int8 text model is re-evaluated on the same test and field sets used in
training and the result is written to metrics.json under "serving", so the
dashboard reports the accuracy of the model that is actually deployed.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent
ART = ROOT / "artifacts"
sys.path.insert(0, str(ROOT / "text"))


def export_text() -> None:
    import torch
    from onnxruntime.quantization import QuantType, quantize_dynamic
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    d = ART / "nlp"
    tok = AutoTokenizer.from_pretrained(d)
    model = AutoModelForSequenceClassification.from_pretrained(d, dtype=torch.float32).eval()
    enc = tok(["sample complaint about a pothole near the school"], return_tensors="pt",
              padding="max_length", max_length=96, truncation=True)
    fp32 = d / "model.fp32.onnx"
    torch.onnx.export(
        model, (enc["input_ids"], enc["attention_mask"]), str(fp32),
        input_names=["input_ids", "attention_mask"], output_names=["logits"],
        dynamic_axes={"input_ids": {0: "batch", 1: "seq"}, "attention_mask": {0: "batch", 1: "seq"},
                      "logits": {0: "batch"}},
        opset_version=17, dynamo=False,
    )
    out = d / "model.int8.onnx"
    quantize_dynamic(str(fp32), str(out), weight_type=QuantType.QInt8)
    fp32.unlink()
    for extra in d.glob("model.fp32.onnx*"):
        extra.unlink()
    print(f"text: {out.name} {out.stat().st_size / 1e6:.1f} MB")
    evaluate_text(out, tok)


def evaluate_text(path: Path, tok) -> None:
    import onnxruntime as ort
    import pandas as pd
    from sklearn.metrics import accuracy_score, f1_score
    from sklearn.model_selection import train_test_split

    from corpus import CATEGORIES, FIELD_SET

    metrics_path = ART / "nlp" / "metrics.json"
    m = json.loads(metrics_path.read_text())
    df = pd.read_csv(ROOT / "data" / "processed" / "complaints_311_style.csv")
    label2id = {c: i for i, c in enumerate(CATEGORIES)}
    y = df["complaint_type"].map(label2id).values
    X = df["nlp_input_text"].tolist()
    # identical split to train_nlp.py (seed 42, stratified 80/10/10)
    _, X_tmp, _, y_tmp = train_test_split(X, y, test_size=0.2, stratify=y, random_state=42)
    _, X_te, _, y_te = train_test_split(X_tmp, y_tmp, test_size=0.5, stratify=y_tmp, random_state=42)

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    sess = ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])

    def predict(texts):
        out = []
        for i in range(0, len(texts), 64):
            e = tok(texts[i:i + 64], padding=True, truncation=True, max_length=96, return_tensors="np")
            logits = sess.run(None, {"input_ids": e["input_ids"].astype(np.int64),
                                     "attention_mask": e["attention_mask"].astype(np.int64)})[0]
            out.extend(logits.argmax(-1).tolist())
        return np.array(out)

    te_pred = predict(X_te)
    fx = [t for t, _ in FIELD_SET]
    fy = np.array([label2id[c] for _, c in FIELD_SET])
    fd_pred = predict(fx)
    lat = []
    for t in X_te[:60]:
        s = time.perf_counter()
        e = tok([t], truncation=True, max_length=96, return_tensors="np")
        sess.run(None, {"input_ids": e["input_ids"].astype(np.int64),
                        "attention_mask": e["attention_mask"].astype(np.int64)})
        lat.append((time.perf_counter() - s) * 1000)
    m["serving"] = {
        "runtime": "onnxruntime CPU, dynamic int8 quantisation",
        "size_mb": round(path.stat().st_size / 1e6, 1),
        "test_accuracy": round(accuracy_score(y_te, te_pred), 4),
        "test_macro_f1": round(f1_score(y_te, te_pred, average="macro"), 4),
        "field_accuracy": round(accuracy_score(fy, fd_pred), 4),
        "latency_ms_1thread": {"p50": round(float(np.percentile(lat, 50)), 2),
                               "p95": round(float(np.percentile(lat, 95)), 2)},
    }
    metrics_path.write_text(json.dumps(m, indent=2))
    print("text serving:", m["serving"])


def export_vision() -> None:
    from ultralytics import YOLO

    v = ART / "vision"
    for pt, imgsz in ((v / "civic_yolov8n.pt", 416), (v / "base" / "yolov8n.pt", 416)):
        model = YOLO(str(pt))
        f = Path(model.export(format="onnx", imgsz=imgsz, opset=12, simplify=True, dynamic=False))
        (f.with_suffix(".names.json")).write_text(json.dumps({int(k): n for k, n in model.names.items()}))
        print(f"vision: {f.relative_to(ROOT)} {f.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    export_text()
    export_vision()
