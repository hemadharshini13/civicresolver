"""
Merge three public datasets into one YOLO detection dataset.

  pothole     keremberke/pothole-segmentation (Roboflow export, COCO json)   -> class 0
  road_crack  ultralytics crack-seg (YOLO polygon labels)                    -> class 1
  waste       keremberke/garbage-object-detection (6 material classes)       -> class 2

Raw zips live in ml/data/raw. Output: ml/data/vision/{images,labels}/{train,val} + civic.yaml
Images not used for training are copied to ml/data/demo/<class>/ for seeding and demos.
"""
from __future__ import annotations

import io
import json
import random
import shutil
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "vision"
DEMO = ROOT / "data" / "demo"
CLASSES = ["pothole", "road_crack", "waste"]
rng = random.Random(13)

stats: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))


def write(split: str, name: str, img_bytes: bytes, lines: list[str], cls: str):
    (OUT / "images" / split).mkdir(parents=True, exist_ok=True)
    (OUT / "labels" / split).mkdir(parents=True, exist_ok=True)
    (OUT / "images" / split / name).write_bytes(img_bytes)
    (OUT / "labels" / split / (Path(name).stem + ".txt")).write_text("\n".join(lines))
    stats[cls][split] += 1


def coco_items(zip_path: Path):
    """yield (filename, bytes, [yolo lines]) from a Roboflow COCO export"""
    with zipfile.ZipFile(zip_path) as z:
        coco = json.loads(z.read("_annotations.coco.json"))
        by_img = defaultdict(list)
        for a in coco["annotations"]:
            by_img[a["image_id"]].append(a)
        for im in coco["images"]:
            w, h = im["width"], im["height"]
            boxes = []
            for a in by_img.get(im["id"], []):
                x, y, bw, bh = a["bbox"]
                if bw < 2 or bh < 2:
                    continue
                boxes.append(((x + bw / 2) / w, (y + bh / 2) / h, bw / w, bh / h))
            yield im["file_name"], z.read(im["file_name"]), boxes


def fmt(cls_id: int, boxes) -> list[str]:
    return [f"{cls_id} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}" for cx, cy, bw, bh in boxes]


def demo_copy(cls: str, name: str, data: bytes):
    d = DEMO / cls
    d.mkdir(parents=True, exist_ok=True)
    (d / name).write_bytes(data)


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    if DEMO.exists():
        shutil.rmtree(DEMO)

    # ---- potholes: all splits pooled, 80/20 split, train oversampled x3 ----
    items = []
    for s in ("train", "valid", "test"):
        items += [it for it in coco_items(RAW / f"pothole_{s}.zip") if it[2]]
    rng.shuffle(items)
    n_val = max(12, len(items) // 5)
    for i, (fn, data, boxes) in enumerate(items):
        if i < 6:
            demo_copy("pothole", f"pothole_{i:02d}.jpg", data)
        if i < n_val:
            write("val", f"ph_{i:03d}.jpg", data, fmt(0, boxes), "pothole")
        else:
            for k in range(3):
                write("train", f"ph_{i:03d}_{k}.jpg", data, fmt(0, boxes), "pothole")

    # ---- cracks: YOLO polygons -> boxes ------------------------------------
    with zipfile.ZipFile(RAW / "crack-seg.zip") as z:
        names = z.namelist()
        for split, n_take, n_demo in (("train", 450, 0), ("val", 90, 0), ("test", 0, 12)):
            imgs = sorted(n for n in names if n.startswith(f"images/{split}/") and n.endswith(".jpg"))
            rng.shuffle(imgs)
            if n_demo:
                for j, n in enumerate(imgs[:n_demo]):
                    demo_copy("road_crack", f"crack_{j:02d}.jpg", z.read(n))
                continue
            for j, n in enumerate(imgs[:n_take]):
                lbl = n.replace("images/", "labels/").rsplit(".", 1)[0] + ".txt"
                if lbl not in names:
                    continue
                boxes = []
                for line in z.read(lbl).decode().strip().splitlines():
                    p = list(map(float, line.split()[1:]))
                    xs, ys = p[0::2], p[1::2]
                    if not xs:
                        continue
                    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
                    boxes.append(((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0))
                if boxes:
                    write(split, f"cr_{split}_{j:04d}.jpg", z.read(n), fmt(1, boxes), "road_crack")

    # ---- waste: 6 material classes collapsed to one ------------------------
    items = [it for it in coco_items(RAW / "garbage_valid.zip") if it[2]]
    rng.shuffle(items)
    for i, (fn, data, boxes) in enumerate(items[:560]):
        if i < 450:
            write("train", f"ws_{i:04d}.jpg", data, fmt(2, boxes), "waste")
        elif i < 540:
            write("val", f"ws_{i:04d}.jpg", data, fmt(2, boxes), "waste")
        else:
            demo_copy("waste", f"waste_{i - 540:02d}.jpg", data)

    yaml = (
        f"path: {OUT.as_posix()}\ntrain: images/train\nval: images/val\n"
        f"names:\n" + "".join(f"  {i}: {c}\n" for i, c in enumerate(CLASSES))
    )
    (OUT / "civic.yaml").write_text(yaml)
    summary = {c: dict(v) for c, v in stats.items()}
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
