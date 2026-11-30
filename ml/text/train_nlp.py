"""
Fine-tune DistilBERT on the 311-style complaint corpus.

    python ml/text/train_nlp.py --rows 10000 --epochs 2

Writes ml/artifacts/nlp/{model files, labels.json, metrics.json}
"""
from __future__ import annotations

import argparse
import json
import random
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import train_test_split
from torch.utils.data import DataLoader, Dataset
from transformers import AutoModelForSequenceClassification, AutoTokenizer, get_linear_schedule_with_warmup

sys.path.insert(0, str(Path(__file__).parent))
from corpus import CATEGORIES, CATEGORY_LABELS, FIELD_SET, generate  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data" / "processed"
OUT_DIR = ROOT / "artifacts" / "nlp"
BASE_MODEL = "distilbert-base-uncased"


class TextDS(Dataset):
    def __init__(self, enc, labels):
        self.enc, self.labels = enc, labels

    def __len__(self):
        return len(self.labels)

    def __getitem__(self, i):
        item = {k: torch.tensor(v[i]) for k, v in self.enc.items()}
        item["labels"] = torch.tensor(self.labels[i])
        return item


def evaluate(model, loader, device):
    model.eval()
    preds, gold, losses = [], [], []
    with torch.no_grad():
        for batch in loader:
            batch = {k: v.to(device) for k, v in batch.items()}
            out = model(**batch)
            losses.append(out.loss.item())
            preds.extend(out.logits.argmax(-1).cpu().tolist())
            gold.extend(batch["labels"].cpu().tolist())
    return float(np.mean(losses)), np.array(preds), np.array(gold)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows", type=int, default=10000)
    ap.add_argument("--epochs", type=int, default=2)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=4e-5)
    ap.add_argument("--max-len", type=int, default=96)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    random.seed(args.seed); np.random.seed(args.seed); torch.manual_seed(args.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"device={device}")

    # ---- data -----------------------------------------------------------
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    records = generate(args.rows, seed=args.seed)
    df = pd.DataFrame([r.__dict__ for r in records])
    df.insert(0, "unique_key", range(30_000_001, 30_000_001 + len(df)))
    df.to_csv(DATA_DIR / "complaints_311_style.csv", index=False)

    # leakage check: the structured label columns must never be the model input
    exact = (df["nlp_input_text"].str.strip().str.lower() == df["complaint_type"].str.lower()).sum()
    assert exact == 0, f"{exact} rows have the label as their entire text"
    label2id = {c: i for i, c in enumerate(CATEGORIES)}
    y = df["complaint_type"].map(label2id).values
    X = df["nlp_input_text"].tolist()
    X_tr, X_tmp, y_tr, y_tmp = train_test_split(X, y, test_size=0.2, stratify=y, random_state=args.seed)
    X_va, X_te, y_va, y_te = train_test_split(X_tmp, y_tmp, test_size=0.5, stratify=y_tmp, random_state=args.seed)
    print(f"train={len(X_tr)} val={len(X_va)} test={len(X_te)}")

    tok = AutoTokenizer.from_pretrained(BASE_MODEL)
    enc = lambda xs: tok(xs, truncation=True, padding="max_length", max_length=args.max_len)  # noqa: E731
    dl_tr = DataLoader(TextDS(enc(X_tr), y_tr), batch_size=args.batch, shuffle=True)
    dl_va = DataLoader(TextDS(enc(X_va), y_va), batch_size=64)
    dl_te = DataLoader(TextDS(enc(X_te), y_te), batch_size=64)
    field_X = [t for t, _ in FIELD_SET]
    field_y = np.array([label2id[c] for _, c in FIELD_SET])
    dl_field = DataLoader(TextDS(enc(field_X), field_y), batch_size=64)

    # ---- model ----------------------------------------------------------
    model = AutoModelForSequenceClassification.from_pretrained(
        BASE_MODEL, num_labels=len(CATEGORIES),
        id2label={i: c for c, i in label2id.items()}, label2id=label2id,
    ).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)
    total = len(dl_tr) * args.epochs
    sched = get_linear_schedule_with_warmup(opt, int(0.06 * total), total)
    scaler = torch.amp.GradScaler(enabled=device == "cuda")

    history, step_loss = [], []
    t0 = time.time()
    step = 0
    for epoch in range(1, args.epochs + 1):
        model.train()
        running = []
        for batch in dl_tr:
            batch = {k: v.to(device) for k, v in batch.items()}
            with torch.autocast(device_type=device, dtype=torch.float16, enabled=device == "cuda"):
                loss = model(**batch).loss
            opt.zero_grad()
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(opt); scaler.update(); sched.step()
            running.append(loss.item()); step += 1
            if step % 10 == 0:
                step_loss.append({"step": step, "loss": round(float(np.mean(running[-10:])), 4)})
        va_loss, va_pred, va_gold = evaluate(model, dl_va, device)
        rec = {
            "epoch": epoch, "train_loss": round(float(np.mean(running)), 4), "val_loss": round(va_loss, 4),
            "val_accuracy": round(accuracy_score(va_gold, va_pred), 4),
            "val_macro_f1": round(f1_score(va_gold, va_pred, average="macro"), 4),
        }
        history.append(rec)
        print(rec)
    train_secs = time.time() - t0

    # ---- evaluation -----------------------------------------------------
    _, te_pred, te_gold = evaluate(model, dl_te, device)
    _, fd_pred, fd_gold = evaluate(model, dl_field, device)
    report = classification_report(te_gold, te_pred, target_names=CATEGORIES, output_dict=True, zero_division=0)

    # latency on single requests (what the API actually does)
    model.eval()
    lat = []
    with torch.no_grad():
        for t in X_te[:100]:
            s = time.perf_counter()
            e = tok(t, return_tensors="pt", truncation=True, max_length=args.max_len).to(device)
            model(**e)
            if device == "cuda":
                torch.cuda.synchronize()
            lat.append((time.perf_counter() - s) * 1000)

    field_errors = [
        {"text": field_X[i], "expected": CATEGORIES[fd_gold[i]], "predicted": CATEGORIES[fd_pred[i]]}
        for i in range(len(field_X)) if fd_gold[i] != fd_pred[i]
    ]

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    model.half().save_pretrained(OUT_DIR, safe_serialization=True)
    tok.save_pretrained(OUT_DIR)
    (OUT_DIR / "labels.json").write_text(json.dumps({"labels": CATEGORIES, "display": CATEGORY_LABELS}, indent=2))
    metrics = {
        "model": "DistilBERT (distilbert-base-uncased) + linear head",
        "version": "nlp-0.4.0",
        "trained_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "device": torch.cuda.get_device_name(0) if device == "cuda" else "cpu",
        "train_seconds": round(train_secs, 1),
        "dataset": {
            "name": "311-style synthetic complaint corpus",
            "rows": len(df), "train": len(X_tr), "val": len(X_va), "test": len(X_te),
            "label_noise": 0.04, "field_set": len(field_X),
            "class_counts": df["complaint_type"].value_counts().to_dict(),
            "leakage_fix": "complaint_type / descriptor excluded from nlp_input_text",
        },
        "hyperparameters": {"epochs": args.epochs, "batch_size": args.batch, "lr": args.lr,
                            "max_len": args.max_len, "optimizer": "AdamW", "precision": "fp16 autocast"},
        "history": history,
        "loss_curve": step_loss,
        "test": {
            "accuracy": round(accuracy_score(te_gold, te_pred), 4),
            "macro_f1": round(f1_score(te_gold, te_pred, average="macro"), 4),
            "weighted_f1": round(f1_score(te_gold, te_pred, average="weighted"), 4),
            "per_class": {c: {k: round(v, 4) for k, v in report[c].items()} for c in CATEGORIES},
            "confusion_matrix": confusion_matrix(te_gold, te_pred).tolist(),
        },
        "field": {
            "accuracy": round(accuracy_score(fd_gold, fd_pred), 4),
            "macro_f1": round(f1_score(fd_gold, fd_pred, average="macro"), 4),
            "confusion_matrix": confusion_matrix(fd_gold, fd_pred, labels=list(range(len(CATEGORIES)))).tolist(),
            "errors": field_errors,
        },
        "latency_ms": {"p50": round(float(np.percentile(lat, 50)), 2), "p95": round(float(np.percentile(lat, 95)), 2)},
        "labels": CATEGORIES,
    }
    (OUT_DIR / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps({k: metrics[k] for k in ("test", "field", "latency_ms")}, indent=2)[:1500])


if __name__ == "__main__":
    main()
