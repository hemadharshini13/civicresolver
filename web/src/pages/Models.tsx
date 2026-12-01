import { useState } from "react";
import { AlertTriangle, BrainCircuit, Cpu, Database, ScanEye, Timer } from "lucide-react";
import { api, type Category } from "../lib/api";
import { CATEGORY, VERIFICATION, pct } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { LineChart, Matrix, SegmentedBar } from "../components/charts";
import { Card, CardHead, CategoryChip, Empty, Segmented, Skeleton } from "../components/ui";

const short = (c: string) => (CATEGORY as Record<string, { short: string }>)[c]?.short ?? (c === "none" ? "Nothing" : c);

function Tile({ label, value, sub, icon: Icon }: { label: string; value: string; sub?: string; icon?: typeof Cpu }) {
  return (
    <Card className="stat" lift>
      <span className="stat-label">
        {Icon && <Icon />}
        {label}
      </span>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-meta">{sub}</div>}
    </Card>
  );
}

function ModelCard({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="kv model-kv">
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function TextModel({ m, ready }: { m: any; ready: boolean }) {
  const [split, setSplit] = useState<"test" | "field">("test");
  if (!m) return <Empty title="No text model metrics found">Run python ml/text/train_nlp.py</Empty>;
  const labels: string[] = m.labels;
  const pc = m.test.per_class;
  return (
    <div className="stack">
      <div className="grid g-4">
        <Tile icon={BrainCircuit} label="Test accuracy" value={pct(m.test.accuracy, 1)} sub={`${m.dataset.test.toLocaleString()} held-out rows`} />
        <Tile label="Macro F1" value={m.test.macro_f1.toFixed(3)} sub="Unweighted mean across classes" />
        <Tile icon={AlertTriangle} label="Field set accuracy" value={pct(m.field.accuracy, 1)} sub={`${m.dataset.field_set} hand-written complaints`} />
        <Tile icon={Timer} label="Inference p50" value={`${m.latency_ms.p50.toFixed(1)} ms`} sub={`p95 ${m.latency_ms.p95.toFixed(1)} ms per request`} />
      </div>
      <div className="grid g-7-5">
        <Card>
          <CardHead title="Training loss" sub="Mean of last 10 optimiser steps" />
          <div className="card-body">
            <LineChart
              height={230}
              labels={m.loss_curve.map((p: any) => String(p.step))}
              xFormat={(s) => `step ${s}`}
              yFormat={(v) => v.toFixed(2)}
              series={[{ key: "l", label: "Train loss", color: "var(--cat-street)", values: m.loss_curve.map((p: any) => p.loss), area: true }]}
            />
          </div>
        </Card>
        <Card>
          <CardHead title="Model card" />
          <div className="card-body">
            <ModelCard
              rows={[
                ["Version", <span className="mono">{m.version}</span>],
                ["Architecture", "DistilBERT base, uncased"],
                ["Status", ready ? <span style={{ color: "var(--good-ink)" }}>Serving</span> : "Not loaded"],
                ["Trained", new Date(m.trained_at).toLocaleString()],
                ["Hardware", m.device],
                ["Training time", `${m.train_seconds.toFixed(0)} s`],
                ["Epochs / batch / LR", `${m.hyperparameters.epochs} / ${m.hyperparameters.batch_size} / ${m.hyperparameters.lr}`],
                ["Max sequence", `${m.hyperparameters.max_len} tokens`],
                ["Corpus", `${m.dataset.rows.toLocaleString()} rows, ${(m.dataset.label_noise * 100).toFixed(0)}% label noise`],
                ["Leakage control", m.dataset.leakage_fix],
                ...(m.serving
                  ? ([
                      ["Serving build", `${m.serving.runtime}, ${m.serving.size_mb} MB`],
                      ["Serving accuracy", `${pct(m.serving.test_accuracy, 1)} test · ${pct(m.serving.field_accuracy, 1)} field`],
                    ] as [string, React.ReactNode][])
                  : []),
              ]}
            />
          </div>
        </Card>
      </div>
      <div className="grid g-1-1">
        <Card>
          <CardHead title="Per-class performance" sub="Test split" />
          <div className="card-body" style={{ paddingTop: 0 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="num">Precision</th>
                  <th className="num">Recall</th>
                  <th className="num">F1</th>
                  <th className="num">Support</th>
                </tr>
              </thead>
              <tbody>
                {labels.map((c) => (
                  <tr key={c}>
                    <td>
                      <CategoryChip category={c as Category} subtle />
                    </td>
                    <td className="num">{pc[c].precision.toFixed(3)}</td>
                    <td className="num">{pc[c].recall.toFixed(3)}</td>
                    <td className="num">
                      <b>{pc[c]["f1-score"].toFixed(3)}</b>
                    </td>
                    <td className="num faint">{pc[c].support}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="divider" />
            <table className="table">
              <thead>
                <tr>
                  <th>Epoch</th>
                  <th className="num">Train loss</th>
                  <th className="num">Val loss</th>
                  <th className="num">Val accuracy</th>
                  <th className="num">Val macro F1</th>
                </tr>
              </thead>
              <tbody>
                {m.history.map((h: any) => (
                  <tr key={h.epoch}>
                    <td>{h.epoch}</td>
                    <td className="num">{h.train_loss.toFixed(4)}</td>
                    <td className="num">{h.val_loss.toFixed(4)}</td>
                    <td className="num">{pct(h.val_accuracy, 1)}</td>
                    <td className="num">{h.val_macro_f1.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card>
          <CardHead title="Confusion matrix" sub="Rows are the routed label, columns the prediction">
            <Segmented
              value={split}
              onChange={setSplit}
              options={[
                { value: "test", label: "Test" },
                { value: "field", label: "Field" },
              ]}
            />
          </CardHead>
          <div className="card-body">
            <Matrix rows={labels.map(short)} cols={labels.map(short)} data={m[split].confusion_matrix} rowTitle="Actual" colTitle="Predicted" />
          </div>
        </Card>
      </div>
      {m.field.errors.length > 0 && (
        <Card>
          <CardHead title="Where it fails" sub="Misclassified complaints from the hand-written field set" />
          <div className="card-body" style={{ paddingTop: 0 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Complaint text</th>
                  <th>Expected</th>
                  <th>Predicted</th>
                </tr>
              </thead>
              <tbody>
                {m.field.errors.map((e: any, i: number) => (
                  <tr key={i}>
                    <td style={{ maxWidth: 560 }}>"{e.text}"</td>
                    <td>
                      <CategoryChip category={e.expected} subtle />
                    </td>
                    <td>
                      <CategoryChip category={e.predicted} subtle />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

function VisionModel({ m, ready, context }: { m: any; ready: boolean; context: boolean }) {
  if (!m) return <Empty title="No vision metrics found">Run python ml/vision/train_yolo.py</Empty>;
  const h = m.history;
  const img = m.dataset.images;
  return (
    <div className="stack">
      <div className="grid g-4">
        <Tile icon={ScanEye} label="mAP@50" value={m.overall.map50.toFixed(3)} sub="Validation, all classes" />
        <Tile label="mAP@50-95" value={m.overall.map50_95.toFixed(3)} sub="COCO-style strict IoU sweep" />
        <Tile label="Precision / recall" value={`${m.overall.precision.toFixed(2)} / ${m.overall.recall.toFixed(2)}`} sub="At the default confidence" />
        <Tile icon={Timer} label="Inference" value={`${m.speed_ms.inference.toFixed(1)} ms`} sub={`plus ${(m.speed_ms.preprocess + m.speed_ms.postprocess).toFixed(1)} ms pre/post, 416 px`} />
      </div>
      <div className="grid g-1-1">
        <Card>
          <CardHead title="Validation mAP by epoch" sub="Both curves share the 0 to 1 scale" />
          <div className="card-body">
            <LineChart
              height={230}
              yMax={1}
              yFormat={(v) => v.toFixed(2)}
              labels={h.map((r: any) => String(r.epoch))}
              xFormat={(s) => `ep ${s}`}
              series={[
                { key: "a", label: "mAP@50", color: "var(--cat-street)", values: h.map((r: any) => r.map50) },
                { key: "b", label: "mAP@50-95", color: "var(--cat-sanitation)", values: h.map((r: any) => r.map50_95) },
              ]}
            />
          </div>
        </Card>
        <Card>
          <CardHead title="Losses by epoch" sub="Train box and class loss against validation box loss" />
          <div className="card-body">
            <LineChart
              height={230}
              yFormat={(v) => v.toFixed(1)}
              labels={h.map((r: any) => String(r.epoch))}
              xFormat={(s) => `ep ${s}`}
              series={[
                { key: "a", label: "Train box", color: "var(--cat-street)", values: h.map((r: any) => r.box_loss) },
                { key: "b", label: "Train cls", color: "var(--cat-sanitation)", values: h.map((r: any) => r.cls_loss) },
                { key: "c", label: "Val box", color: "var(--cat-parking)", values: h.map((r: any) => r.val_box_loss) },
              ]}
            />
          </div>
        </Card>
      </div>
      <div className="grid g-7-5">
        <Card>
          <CardHead title="Per-class validation" />
          <div className="card-body" style={{ paddingTop: 0 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Detector class</th>
                  <th>Maps to</th>
                  <th className="num">Precision</th>
                  <th className="num">Recall</th>
                  <th className="num">mAP@50</th>
                  <th className="num">mAP@50-95</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(m.per_class).map(([c, v]: [string, any]) => (
                  <tr key={c}>
                    <td className="cell-title" style={{ textTransform: "capitalize" }}>{c.replace("_", " ")}</td>
                    <td>
                      <CategoryChip category={c === "waste" ? "sanitation" : "street_condition"} subtle />
                    </td>
                    <td className="num">{v.precision.toFixed(3)}</td>
                    <td className="num">{v.recall.toFixed(3)}</td>
                    <td className="num">
                      <b>{v.map50.toFixed(3)}</b>
                    </td>
                    <td className="num">{v.map50_95.toFixed(3)}</td>
                  </tr>
                ))}
                <tr>
                  <td className="cell-title">Vehicles (COCO)</td>
                  <td>
                    <CategoryChip category="illegal_parking" subtle />
                  </td>
                  <td colSpan={4} className="faint">
                    Pretrained context detector, not fine-tuned. Car, motorcycle, truck, bus provide parking and obstruction evidence.
                  </td>
                </tr>
              </tbody>
            </table>
            <div className="callout warn" style={{ marginTop: 14 }}>
              <AlertTriangle />
              <span>
                Blocked Road has no dedicated visual class yet (fallen trees, debris, flooding). Those reports are verified by text and vehicle context only,
                and photos usually come back inconclusive. Collecting a labelled obstruction set is the next data milestone.
              </span>
            </div>
          </div>
        </Card>
        <Card>
          <CardHead title="Training data" />
          <div className="card-body stack" style={{ gap: 18 }}>
            <SegmentedBar
              parts={Object.entries(img).map(([c, v]: [string, any]) => ({
                key: c,
                label: `${c.replace("_", " ")} (train)`,
                value: v.train,
                color: ({ pothole: "var(--cat-street)", road_crack: "var(--series-5)", waste: "var(--cat-sanitation)" } as Record<string, string>)[c] ?? "var(--series-neutral)",
              }))}
            />
            <ModelCard
              rows={[
                ["Version", <span className="mono">{m.version}</span>],
                ["Status", ready ? <span style={{ color: "var(--good-ink)" }}>Serving{context ? " with context detector" : ""}</span> : "Not loaded"],
                ["Base weights", m.hyperparameters.base],
                ["Epochs run", `${m.hyperparameters.epochs_run} of ${m.hyperparameters.epochs_planned}`],
                ["Image size", `${m.hyperparameters.imgsz} px`],
                ["Training time", `${(m.train_seconds / 60).toFixed(1)} min`],
                ["Validation images", Object.values(img).reduce((a: number, v: any) => a + (v.val ?? 0), 0)],
              ]}
            />
            <div className="stack" style={{ gap: 6 }}>
              <span className="eyebrow">Sources</span>
              {Object.entries(m.dataset.sources).map(([k, v]) => (
                <div key={k} className="faint" style={{ fontSize: 12 }}>
                  <span style={{ color: "var(--text-2)", textTransform: "capitalize" }}>{k.replace("_", " ")}</span>: {String(v)}
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Runtime({ r, agreement }: { r: any; agreement: any }) {
  const order = ["verified", "inconclusive", "text_only", "mismatch"] as const;
  const colors = { verified: "var(--good)", inconclusive: "var(--p-medium)", text_only: "var(--p-low)", mismatch: "var(--p-critical)" };
  return (
    <div className="stack">
      <div className="grid g-4">
        <Tile icon={Timer} label="End to end p50" value={r.total_ms.p50 !== null ? `${r.total_ms.p50} ms` : "n/a"} sub={`p95 ${r.total_ms.p95 ?? "n/a"} ms over ${r.sample} reports`} />
        <Tile icon={BrainCircuit} label="Text stage p50" value={r.text_ms.p50 !== null ? `${r.text_ms.p50} ms` : "n/a"} sub={`p95 ${r.text_ms.p95 ?? "n/a"} ms`} />
        <Tile icon={ScanEye} label="Vision stage p50" value={r.vision_ms.p50 !== null ? `${r.vision_ms.p50} ms` : "n/a"} sub={`p95 ${r.vision_ms.p95 ?? "n/a"} ms, two detectors`} />
        <Tile icon={Database} label="Low confidence" value={String(r.low_confidence)} sub="Text confidence under 60%, held for review" />
      </div>
      <div className="grid g-5-7">
        <Card>
          <CardHead title="Cross-verification outcomes" sub={`Last ${r.sample} reports`} />
          <div className="card-body stack" style={{ gap: 16 }}>
            <SegmentedBar
              parts={order.map((k) => ({
                key: k,
                label: VERIFICATION[k].label,
                value: r.verification[k] ?? 0,
                color: colors[k],
                ink: k === "inconclusive" ? "#0b0b0b" : "#fff",
              }))}
            />
            <div className="stack" style={{ gap: 8 }}>
              {order.map((k) => (
                <div key={k} className="row" style={{ fontSize: 12.5 }}>
                  <span style={{ width: 120 }}>{VERIFICATION[k].label}</span>
                  <span className="faint" style={{ flex: 1 }}>
                    {VERIFICATION[k].hint}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Card>
        <Card>
          <CardHead title="Text and vision agreement" sub="Reports with photos. Rows are the text prediction, columns the vision prediction." />
          <div className="card-body">
            <Matrix rows={agreement.rows.map(short)} cols={agreement.cols.map(short)} data={agreement.matrix} rowTitle="Text says" colTitle="Vision says" />
          </div>
        </Card>
      </div>
    </div>
  );
}

export default function Models() {
  const [tab, setTab] = useState<"nlp" | "vision" | "runtime">("nlp");
  const data = useAsync(() => api.models(), []);
  const d = data.data;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Model performance</h1>
          <p className="page-sub">Offline evaluation from the last training run, and live behaviour of the serving pipeline.</p>
        </div>
      </div>
      <div className="tabs" role="tablist" style={{ marginBottom: 18 }}>
        {(
          [
            ["nlp", "Text classifier"],
            ["vision", "Vision detector"],
            ["runtime", "Fusion and runtime"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {!d ? (
        <div className="grid g-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} h={110} />
          ))}
        </div>
      ) : tab === "nlp" ? (
        <TextModel m={d.nlp.metrics} ready={d.nlp.ready} />
      ) : tab === "vision" ? (
        <VisionModel m={d.vision.metrics} ready={d.vision.ready} context={d.vision.context_ready} />
      ) : (
        <Runtime r={d.runtime} agreement={d.agreement} />
      )}
    </div>
  );
}
