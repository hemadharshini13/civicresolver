"""
Fine-tune YOLOv8n on the merged civic dataset.

    python ml/vision/train_yolo.py --epochs 30

Copies best.pt to ml/artifacts/vision/civic_yolov8n.pt and writes metrics.json
(training curves parsed from Ultralytics results.csv + per-class val metrics).
"""
from __future__ import annotations

import argparse
import csv
import json
import shutil
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "vision" / "civic.yaml"
RUNS = ROOT / "runs"
OUT = ROOT / "artifacts" / "vision"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--imgsz", type=int, default=416)
    ap.add_argument("--batch", type=int, default=16)
    args = ap.parse_args()

    from ultralytics import YOLO

    OUT.mkdir(parents=True, exist_ok=True)
    weights_dir = OUT / "base"
    weights_dir.mkdir(exist_ok=True)

    t0 = time.time()
    model = YOLO(str(weights_dir / "yolov8n.pt") if (weights_dir / "yolov8n.pt").exists() else "yolov8n.pt")
    model.train(
        data=str(DATA), epochs=args.epochs, imgsz=args.imgsz, batch=args.batch,
        project=str(RUNS), name="civic", exist_ok=True, seed=7, patience=12,
        workers=2, plots=True, verbose=False, cos_lr=True,
    )
    secs = time.time() - t0
    run = RUNS / "civic"
    shutil.copy(run / "weights" / "best.pt", OUT / "civic_yolov8n.pt")
    # keep the COCO base weights next to it; the API uses them as the context detector
    if Path("yolov8n.pt").exists():
        shutil.move("yolov8n.pt", weights_dir / "yolov8n.pt")

    # ---- curves ------------------------------------------------------------
    history = []
    with open(run / "results.csv") as f:
        for row in csv.DictReader(f):
            row = {k.strip(): v for k, v in row.items()}
            history.append({
                "epoch": int(float(row["epoch"])),
                "box_loss": round(float(row["train/box_loss"]), 4),
                "cls_loss": round(float(row["train/cls_loss"]), 4),
                "val_box_loss": round(float(row["val/box_loss"]), 4),
                "precision": round(float(row["metrics/precision(B)"]), 4),
                "recall": round(float(row["metrics/recall(B)"]), 4),
                "map50": round(float(row["metrics/mAP50(B)"]), 4),
                "map50_95": round(float(row["metrics/mAP50-95(B)"]), 4),
            })

    # ---- final per-class validation on best weights -------------------------
    best = YOLO(str(OUT / "civic_yolov8n.pt"))
    v = best.val(data=str(DATA), imgsz=args.imgsz, batch=args.batch, plots=False, verbose=False,
                 project=str(RUNS), name="civic_val", exist_ok=True)
    names = best.names
    per_class = {}
    for i, c in enumerate(v.box.ap_class_index):
        p, r, ap50, ap = v.box.class_result(i)
        per_class[names[int(c)]] = {"precision": round(float(p), 4), "recall": round(float(r), 4),
                                    "map50": round(float(ap50), 4), "map50_95": round(float(ap), 4)}
    summary = json.loads((DATA.parent / "summary.json").read_text())
    metrics = {
        "model": "YOLOv8n fine-tuned (3 classes) + COCO YOLOv8n context detector",
        "version": "vision-0.3.1",
        "trained_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "train_seconds": round(secs, 1),
        "hyperparameters": {"epochs_planned": args.epochs, "epochs_run": len(history), "imgsz": args.imgsz,
                            "batch": args.batch, "base": "yolov8n.pt (COCO)", "lr_schedule": "cosine"},
        "dataset": {"classes": list(names.values()), "images": summary,
                    "sources": {
                        "pothole": "keremberke/pothole-segmentation (Roboflow, CC BY 4.0)",
                        "road_crack": "Ultralytics crack-seg (Roboflow, CC BY 4.0)",
                        "waste": "keremberke/garbage-object-detection (Roboflow, CC BY 4.0)"}},
        "overall": {"precision": round(float(v.box.mp), 4), "recall": round(float(v.box.mr), 4),
                    "map50": round(float(v.box.map50), 4), "map50_95": round(float(v.box.map), 4)},
        "per_class": per_class,
        "speed_ms": {k: round(float(x), 2) for k, x in v.speed.items()},
        "history": history,
    }
    (OUT / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps(metrics["overall"], indent=2), json.dumps(per_class, indent=2))


if __name__ == "__main__":
    main()
