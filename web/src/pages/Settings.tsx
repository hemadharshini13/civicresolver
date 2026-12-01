import { useEffect, useMemo, useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import { api, type OpsSettings } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { SegmentedBar } from "../components/charts";
import { Card, CardHead, Skeleton, Switch, useToast } from "../components/ui";

const FACTORS: { key: string; label: string; hint: string; color: string }[] = [
  { key: "severity", label: "Category severity", hint: "Blocked road 0.85, street 0.70, sanitation 0.60, parking 0.35", color: "var(--cat-street)" },
  { key: "recurrence", label: "Report recurrence", hint: "Saturating curve: 1 report 0, 4 reports 0.63, 10 reports 0.95", color: "var(--cat-sanitation)" },
  { key: "proximity", label: "Critical infrastructure", hint: "Hospitals, schools, transit hubs; decays over 300 m", color: "var(--cat-parking)" },
  { key: "urgency", label: "Urgency language", hint: "Lexicon: injury, accident, ambulance, child, flooding", color: "var(--cat-blocked)" },
  { key: "age", label: "Time open", hint: "Linear to one week, then saturates", color: "var(--series-5)" },
  { key: "verification", label: "Evidence quality", hint: "Photo verified 1.0, text only 0.5, mismatch 0.15", color: "var(--series-neutral)" },
];

function Slider({ label, hint, value, min, max, step, format, onChange }: { label: string; hint?: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }) {
  const p = ((value - min) / (max - min)) * 100;
  return (
    <label className="setting">
      <div className="setting-head">
        <span className="setting-label">{label}</span>
        <b className="tnum">{format(value)}</b>
      </div>
      <input type="range" className="range" min={min} max={max} step={step} value={value} style={{ ["--p" as string]: `${p}%` }} onChange={(e) => onChange(+e.target.value)} />
      {hint && <span className="setting-hint">{hint}</span>}
    </label>
  );
}

export default function Settings() {
  const toast = useToast();
  const remote = useAsync(() => api.settings(), []);
  const health = useAsync(() => api.health(), []);
  const [s, setS] = useState<OpsSettings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (remote.data) setS(remote.data);
  }, [remote.data]);

  const dirty = useMemo(() => JSON.stringify(s) !== JSON.stringify(remote.data), [s, remote.data]);
  const total = s ? Object.values(s.priority_weights).reduce((a, b) => a + b, 0) || 1 : 1;
  const set = <K extends keyof OpsSettings>(k: K, v: OpsSettings[K]) => setS((x) => (x ? { ...x, [k]: v } : x));

  const save = async () => {
    if (!s) return;
    setSaving(true);
    try {
      const weightsChanged = JSON.stringify(s.priority_weights) !== JSON.stringify(remote.data?.priority_weights);
      const res = await api.saveSettings(weightsChanged ? s : { ...s, priority_weights: undefined });
      remote.setData({ ...res, rescored: undefined });
      toast({ title: "Configuration saved", body: res.rescored ? `${res.rescored} open issues rescored with the new weights` : "Applies to the next report" });
    } catch (e) {
      toast({ title: "Save failed", body: String(e), kind: "error" });
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    const res = await api.resetSettings();
    remote.setData(res);
    toast({ title: "Defaults restored" });
  };

  if (!s) {
    return (
      <div className="page">
        <Skeleton h={28} w={260} />
        <Skeleton h={400} style={{ marginTop: 20 }} />
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Configuration</h1>
          <p className="page-sub">Operational thresholds used by the pipeline. Changes take effect without a redeploy.</p>
        </div>
        <div className="row">
          <button className="btn ghost" onClick={reset}>
            <RotateCcw /> Restore defaults
          </button>
          <button className="btn primary" onClick={save} disabled={!dirty || saving}>
            {saving ? <span className="spinner" /> : <Save />} Save changes
          </button>
        </div>
      </div>

      <div className="grid g-1-1">
        <div className="stack">
          <Card>
            <CardHead title="Spatial aggregation" sub="How reports are grouped into master issues" />
            <div className="card-body stack" style={{ gap: 22 }}>
              <Slider
                label="Cluster radius"
                hint="A new report joins the nearest open issue of the same category inside this radius."
                value={s.cluster_radius_m}
                min={10}
                max={500}
                step={5}
                format={(v) => `${v} m`}
                onChange={(v) => set("cluster_radius_m", v)}
              />
              <Slider
                label="Matching window"
                hint="Issues with no new report for longer than this are not merged into."
                value={s.cluster_window_days}
                min={1}
                max={90}
                step={1}
                format={(v) => `${v} days`}
                onChange={(v) => set("cluster_window_days", v)}
              />
              <div className="radius-preview">
                <svg viewBox="0 0 220 120">
                  <circle cx="110" cy="60" r={Math.min(56, 8 + s.cluster_radius_m / 9)} className="rp-zone" />
                  <circle cx="110" cy="60" r="5" className="rp-centre" />
                  {[
                    [70, 40],
                    [140, 72],
                    [118, 28],
                    [168, 44],
                    [56, 92],
                    [96, 84],
                  ].map(([x, y], i) => {
                    const inside = Math.hypot(x - 110, y - 60) <= Math.min(56, 8 + s.cluster_radius_m / 9);
                    return <circle key={i} cx={x} cy={y} r="3.5" className={inside ? "rp-in" : "rp-out"} />;
                  })}
                </svg>
                <span className="faint" style={{ fontSize: 12 }}>
                  Illustration: filled dots would merge into the centre issue at {s.cluster_radius_m} m.
                </span>
              </div>
            </div>
          </Card>

          <Card>
            <CardHead title="Multimodal fusion" sub="Balance between the text and vision models" />
            <div className="card-body stack" style={{ gap: 22 }}>
              <Slider
                label="Text model weight"
                hint="Vision gets the remainder. Text is weighted higher because many reports arrive without a usable photo."
                value={s.fusion_text_weight}
                min={0.3}
                max={1}
                step={0.05}
                format={(v) => `${Math.round(v * 100)}% text · ${Math.round((1 - v) * 100)}% vision`}
                onChange={(v) => set("fusion_text_weight", v)}
              />
              <Slider
                label="Detector confidence floor"
                value={s.vision_min_conf}
                min={0.05}
                max={0.9}
                step={0.05}
                format={(v) => v.toFixed(2)}
                onChange={(v) => set("vision_min_conf", v)}
              />
              <Slider
                label="Verification threshold"
                hint="Minimum visual evidence for the text category before a report counts as photo verified."
                value={s.verify_threshold}
                min={0.05}
                max={0.9}
                step={0.05}
                format={(v) => v.toFixed(2)}
                onChange={(v) => set("verify_threshold", v)}
              />
            </div>
          </Card>

          <Card>
            <CardHead title="Automation" />
            <div className="card-body">
              <div className="row setting-row">
                <div style={{ flex: 1 }}>
                  <div className="setting-label">Auto-assign high and critical issues</div>
                  <div className="setting-hint">Confident triage on issues scoring 55 or more dispatches the on-duty crew immediately.</div>
                </div>
                <Switch checked={s.auto_assign} onChange={(v) => set("auto_assign", v)} label="Auto-assign" />
              </div>
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card>
            <CardHead title="Priority weights" sub="Relative importance of each factor. Normalised to 100% on save." />
            <div className="card-body stack" style={{ gap: 20 }}>
              <SegmentedBar
                parts={FACTORS.map((f) => ({ key: f.key, label: f.label, value: Math.round((s.priority_weights[f.key] / total) * 100), color: f.color, ink: "#fff" }))}
              />
              {FACTORS.map((f) => (
                <Slider
                  key={f.key}
                  label={f.label}
                  hint={f.hint}
                  value={s.priority_weights[f.key]}
                  min={0}
                  max={0.5}
                  step={0.01}
                  format={(v) => `${Math.round((v / total) * 100)}%`}
                  onChange={(v) => set("priority_weights", { ...s.priority_weights, [f.key]: v })}
                />
              ))}
            </div>
          </Card>

          <Card>
            <CardHead title="System" />
            <div className="card-body">
              <dl className="kv">
                <dt>API version</dt>
                <dd className="mono">{health.data?.version ?? "..."}</dd>
                <dt>Database engine</dt>
                <dd>{health.data?.database === "postgis" ? "PostgreSQL + PostGIS (ST_DWithin)" : "SQLite (development, haversine)"}</dd>
                <dt>Inference device</dt>
                <dd>{health.data?.device === "cuda" ? "CUDA GPU (PyTorch)" : health.data?.runtime === "onnx" ? "CPU (ONNX Runtime, int8 text model)" : "CPU"}</dd>
                <dt>Text model</dt>
                <dd>{health.data?.models.text ? "Loaded" : "Missing"}</dd>
                <dt>Vision models</dt>
                <dd>{health.data ? `${health.data.models.vision ? "civic" : "civic missing"}${health.data.models.context ? " + COCO context" : ""}` : "..."}</dd>
              </dl>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
