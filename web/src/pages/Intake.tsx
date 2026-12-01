import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import L from "leaflet";
import { Circle, Marker } from "react-leaflet";
import {
  ArrowUpRight,
  Check,
  Crosshair,
  FileSearch,
  GitMerge,
  Gauge,
  ImagePlus,
  Layers3,
  PlusCircle,
  ScanEye,
  Trash2,
  Type,
  UploadCloud,
} from "lucide-react";
import { api, type Category, type IngestResult } from "../lib/api";
import { CATEGORY, CATEGORY_KEYS, metres, pct } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { CityMap, cssColor } from "../components/CityMap";
import { DetectionImage } from "../components/DetectionImage";
import { ProbBars } from "../components/charts";
import { BandBadge, Card, CardHead, CategoryChip, PriorityMeter, Segmented, VerificationBadge, useToast } from "../components/ui";
import { useTheme } from "../lib/theme";

const SAMPLES: { label: string; text: string; lat: number; lon: number; photo?: string }[] = [
  {
    label: "Pothole near CMCH",
    text: "Big pothole right in front of the medical college hospital gate, ambulances are swerving to avoid it. Two wheeler fell yesterday night.",
    lat: 10.99668,
    lon: 76.96915,
    photo: "/media/seed/pothole_02.jpg",
  },
  {
    label: "Bin overflowing, Ukkadam",
    text: "Community bin near Ukkadam bus stand is overflowing for 4 days, waste spilling on the road and dogs spreading it. Smell is unbearable.",
    lat: 10.98845,
    lon: 76.96245,
    photo: "/media/seed/waste_04.jpg",
  },
  {
    label: "Car blocking gate",
    text: "Some SUV parked across our gate on RS Puram 5th street since morning, cannot take out the car. Owner not reachable.",
    lat: 11.0095,
    lon: 76.9512,
  },
  {
    label: "Tree down, Race Course",
    text: "Huge tree branch fell across the road near Race Course after the rain, traffic completely stuck and school buses cannot go.",
    lat: 11.0006,
    lon: 76.9748,
  },
  {
    label: "Mismatched photo",
    text: "Bikes parked all over the footpath near Gandhipuram, pedestrians are walking on the road.",
    lat: 11.0178,
    lon: 76.9671,
    photo: "/media/seed/crack_03.jpg",
  },
];
const SAMPLE_PHOTOS = ["pothole_00", "pothole_04", "crack_01", "crack_07", "waste_04", "waste_05"].map((n) => `/media/seed/${n}.jpg`);

const draftIcon = L.divIcon({ className: "", iconSize: [22, 22], iconAnchor: [11, 22], html: '<div class="draft-pin"></div>' });

const STAGES = [
  { key: "text", label: "Text classification", sub: "DistilBERT", icon: Type },
  { key: "vision", label: "Visual detection", sub: "YOLOv8n civic + context", icon: ScanEye },
  { key: "fusion", label: "Late fusion and verification", sub: "Weighted evidence", icon: Layers3 },
  { key: "spatial", label: "Spatial aggregation", sub: "Radius search on open issues", icon: GitMerge },
  { key: "score", label: "Priority scoring", sub: "Six explainable factors", icon: Gauge },
] as const;

async function urlToFile(url: string): Promise<File> {
  const blob = await (await fetch(url)).blob();
  return new File([blob], url.split("/").pop() ?? "photo.jpg", { type: blob.type || "image/jpeg" });
}

export default function Intake() {
  const toast = useToast();
  const { theme } = useTheme();
  const meta = useAsync(() => api.meta(), []);
  const settings = useAsync(() => api.settings(), []);
  const open = useAsync(() => api.issues({ status: "open", limit: 1000 }), []);
  const [text, setText] = useState("");
  const [pos, setPos] = useState<[number, number] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [channel, setChannel] = useState("operator");
  const [busy, setBusy] = useState<"dry" | "submit" | null>(null);
  const [result, setResult] = useState<IngestResult | null>(null);
  const [committed, setCommitted] = useState(false);
  const [stage, setStage] = useState(-1);
  const [drag, setDrag] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file) return setPreview(null);
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  // staged reveal of the pipeline once a result arrives
  useEffect(() => {
    if (!result) return;
    setStage(-1);
    let k = -1;
    const id = setInterval(() => {
      k += 1;
      setStage(k);
      if (k >= STAGES.length) clearInterval(id);
    }, 260);
    return () => clearInterval(id);
  }, [result]);

  const loadSample = async (s: (typeof SAMPLES)[number]) => {
    setText(s.text);
    setPos([s.lat, s.lon]);
    setResult(null);
    if (!s.photo) return setFile(null);
    setPhotoLoading(true);
    try {
      setFile(await urlToFile(s.photo).catch(() => null));
    } finally {
      setPhotoLoading(false);
    }
  };

  const run = async (dry: boolean) => {
    if (!pos) return toast({ title: "Drop a pin on the map", body: "Click the map to set the report location", kind: "error" });
    if (text.trim().length < 8) return toast({ title: "Description too short", kind: "error" });
    const fd = new FormData();
    fd.set("text", text);
    fd.set("lat", String(pos[0]));
    fd.set("lon", String(pos[1]));
    fd.set("channel", channel);
    fd.set("dry_run", String(dry));
    if (file) fd.set("image", file);
    setBusy(dry ? "dry" : "submit");
    try {
      const r = await api.submitReport(fd);
      setResult(r);
      setCommitted(!dry);
      if (!dry) {
        toast({
          title: r.created ? `New issue ${r.issue?.code} opened` : `Merged into ${r.issue?.code}`,
          body: `Priority ${Math.round(r.issue?.priority ?? 0)} · ${r.report?.code}`,
        });
        open.reload();
      }
    } catch (e) {
      toast({ title: "Pipeline error", body: String((e as Error).message), kind: "error" });
    } finally {
      setBusy(null);
    }
  };

  const reset = () => {
    setText("");
    setFile(null);
    setPos(null);
    setResult(null);
    setStage(-1);
  };

  const a = result?.analysis;
  const matchCode = result?.match?.issue_code ?? (result && !result.created ? result.issue?.code : null);
  const matchDist = result?.match?.distance_m ?? result?.distance_m;
  const accent = useMemo(() => cssColor("var(--accent)"), [theme]);
  const center: [number, number] = meta.data?.city.center ?? [11.0168, 76.9558];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">New report</h1>
          <p className="page-sub">Log a citizen complaint and watch the multimodal pipeline triage it in real time.</p>
        </div>
        <div className="sample-row">
          <span className="faint" style={{ fontSize: 12 }}>
            Try a scenario
          </span>
          {SAMPLES.map((s) => (
            <button key={s.label} className="btn sm" onClick={() => loadSample(s)}>
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid g-5-7 intake-grid">
        {/* ------------------------------------------------------- form */}
        <Card spot={false}>
          <CardHead title="Complaint details" sub="All three inputs feed the pipeline. Photo is optional." />
          <div className="card-body stack" style={{ gap: 16 }}>
            <label className="field">
              <span className="field-label">Description as written by the citizen</span>
              <textarea
                className="textarea"
                value={text}
                maxLength={1000}
                onChange={(e) => setText(e.target.value)}
                placeholder="e.g. Garbage not collected for a week near the school on 3rd street, kids are falling sick"
              />
              <span className="faint" style={{ fontSize: 11.5, textAlign: "right" }}>
                {text.length} / 1000
              </span>
            </label>

            <div className="field">
              <span className="field-label">Photo evidence</span>
              {preview ? (
                <div className="photo-preview">
                  <img src={preview} alt="Attached" />
                  <button className="btn sm" onClick={() => setFile(null)}>
                    <Trash2 /> Remove
                  </button>
                </div>
              ) : (
                <div
                  className={`dropzone ${drag ? "drag" : ""}`}
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDrag(true);
                  }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDrag(false);
                    const f = e.dataTransfer.files[0];
                    if (f) setFile(f);
                  }}
                >
                  <UploadCloud />
                  <div>
                    <b>Drop a photo</b> or click to browse
                  </div>
                  <div className="faint" style={{ fontSize: 12 }}>
                    JPEG, PNG or WebP up to 8 MB
                  </div>
                </div>
              )}
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => e.target.files?.[0] && setFile(e.target.files[0])} />
              {!preview && (
                <div className="thumb-strip">
                  <span className="faint" style={{ fontSize: 11.5 }}>
                    <ImagePlus size={12} /> Held-out test photos
                  </span>
                  {SAMPLE_PHOTOS.map((u) => (
                    <button
                      key={u}
                      className="thumb"
                      onClick={async () => {
                        setPhotoLoading(true);
                        try {
                          setFile(await urlToFile(u));
                        } finally {
                          setPhotoLoading(false);
                        }
                      }}
                    >
                      <img src={u} alt="" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="field">
              <span className="field-label row">
                Location
                <span className="spacer" />
                <span className="faint mono" style={{ fontSize: 11.5 }}>
                  {pos ? `${pos[0].toFixed(5)}, ${pos[1].toFixed(5)}` : "click the map to drop a pin"}
                </span>
              </span>
              <div className="intake-map">
                <CityMap
                  center={center}
                  zoom={13}
                  issues={open.data?.items ?? []}
                  hoverTooltips
                  onMapClick={(lat, lon) => {
                    setPos([lat, lon]);
                    setResult(null);
                  }}
                  flyTo={pos}
                  className="crosshair-cursor"
                >
                  {pos && <Marker position={pos} icon={draftIcon} />}
                  {pos && settings.data && (
                    <Circle center={pos} radius={settings.data.cluster_radius_m} pathOptions={{ color: accent, weight: 1.5, fillOpacity: 0.06, fillColor: accent }} />
                  )}
                </CityMap>
                {!pos && (
                  <div className="map-hint">
                    <Crosshair size={14} /> Click to place the report
                  </div>
                )}
              </div>
            </div>

            <div className="row" style={{ flexWrap: "wrap" }}>
              <Segmented
                value={channel}
                onChange={setChannel}
                options={[
                  { value: "operator", label: "Operator desk" },
                  { value: "call_centre", label: "Call centre" },
                  { value: "mobile", label: "Mobile" },
                  { value: "web", label: "Web" },
                ]}
              />
              <span className="spacer" />
              <button className="btn ghost" onClick={reset}>
                Clear
              </button>
              <button className="btn" onClick={() => run(true)} disabled={!!busy || photoLoading}>
                {busy === "dry" ? <span className="spinner" /> : <FileSearch />}
                Analyse only
              </button>
              <button className="btn accent" onClick={() => run(false)} disabled={!!busy || photoLoading}>
                {busy === "submit" ? <span className="spinner" /> : <Check />}
                Submit report
              </button>
            </div>
          </div>
        </Card>

        {/* ------------------------------------------------------- result */}
        <div className="stack">
          <Card spot={false}>
            <CardHead title="Pipeline trace" sub={a ? `${a.timings_ms.total.toFixed(0)} ms end to end${committed ? " · committed" : " · dry run, nothing saved"}` : "Waiting for input"} />
            <div className="card-body">
              <ol className="stages">
                {STAGES.map((s, idx) => {
                  const done = a && stage > idx;
                  const active = a && stage === idx;
                  const skipped = s.key === "vision" && a && !a.vision;
                  const ms = s.key === "text" ? a?.timings_ms.text : s.key === "vision" ? a?.timings_ms.vision : undefined;
                  let out: React.ReactNode = null;
                  if (done && a) {
                    if (s.key === "text") out = <><CategoryChip category={a.text.category} subtle /> {pct(a.text.confidence, 1)}</>;
                    if (s.key === "vision") out = skipped ? "No photo, skipped" : a.vision?.category ? <><CategoryChip category={a.vision.category} subtle /> {a.vision.detections.length} object{a.vision.detections.length === 1 ? "" : "s"}</> : "Nothing relevant detected";
                    if (s.key === "fusion") out = <VerificationBadge v={a.fusion.verification} />;
                    if (s.key === "spatial") out = matchCode ? <span>Matches <b className="mono">{matchCode}</b> at {metres(matchDist)}</span> : "No open issue nearby, new cluster";
                    if (s.key === "score") out = result?.priority ? <PriorityMeter score={result.priority.score} showLabel /> : committed ? null : <span className="faint">Scored on submit</span>;
                  }
                  return (
                    <li key={s.key} className={`stage ${done ? "done" : ""} ${active ? "active" : ""} ${skipped && done ? "skipped" : ""}`}>
                      <span className="stage-icon">{done ? <Check size={14} /> : <s.icon size={14} />}</span>
                      <div className="stage-text">
                        <div className="stage-label">{s.label}</div>
                        <div className="faint" style={{ fontSize: 11.5 }}>
                          {s.sub}
                          {ms !== undefined && done && !skipped ? ` · ${ms.toFixed(0)} ms` : ""}
                        </div>
                      </div>
                      <div className="stage-out">{out}</div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </Card>

          {a && stage >= STAGES.length && (
            <>
              <div className="grid g-1-1" style={{ animation: "fade-up var(--t-slow) var(--ease-out)" }}>
                <Card>
                  <CardHead title="Text model" sub="Softmax over municipal categories" />
                  <div className="card-body">
                    <ProbBars
                      rows={CATEGORY_KEYS.map((c) => ({ key: c, label: CATEGORY[c].label, value: a.text.probs[c], color: CATEGORY[c].color, top: c === a.text.category }))}
                    />
                    {a.urgency.terms.length > 0 && (
                      <div className="ai-row" style={{ marginTop: 14 }}>
                        <span className="faint">Urgency {Math.round(a.urgency.score * 100)}</span>
                        <span className="terms">
                          {a.urgency.terms.map((t) => (
                            <span key={t} className="term">
                              {t}
                            </span>
                          ))}
                        </span>
                      </div>
                    )}
                  </div>
                </Card>
                <Card>
                  <CardHead title="Fused decision" sub={`Text weight ${(settings.data?.fusion_text_weight ?? 0.65) * 100}% · vision ${100 - (settings.data?.fusion_text_weight ?? 0.65) * 100}%`} />
                  <div className="card-body">
                    <ProbBars
                      rows={CATEGORY_KEYS.map((c) => ({ key: c, label: CATEGORY[c].label, value: a.fusion.scores[c as Category], color: CATEGORY[c].color, top: c === a.fusion.category }))}
                    />
                    <div className={`callout ${a.fusion.verification === "verified" ? "good" : a.fusion.verification === "mismatch" ? "bad" : ""}`} style={{ marginTop: 14 }}>
                      <ScanEye />
                      <span>
                        {a.fusion.verification === "verified" && "The photo contains what the citizen described. Evidence weight raised."}
                        {a.fusion.verification === "mismatch" && "The photo shows a different issue than the text. Routed to a duty officer for review."}
                        {a.fusion.verification === "inconclusive" && "A photo was attached but the detectors found nothing relevant to the description."}
                        {a.fusion.verification === "text_only" && "No photo attached. Decision is based on the text model alone."}
                        {a.fusion.needs_review && a.fusion.verification !== "mismatch" && " Confidence is low, so this will wait for manual triage."}
                      </span>
                    </div>
                  </div>
                </Card>
              </div>

              {a.vision && preview && (
                <Card>
                  <CardHead title="Detections" sub="Hover a box to isolate it. Dashed boxes come from the COCO context detector." />
                  <div className="card-body det-layout">
                    <DetectionImage src={preview} detections={a.vision.detections} />
                    <div className="det-list">
                      {a.vision.detections.length === 0 && <div className="faint">No objects above the confidence threshold.</div>}
                      {a.vision.detections.slice(0, 8).map((d, i) => (
                        <div key={i} className="det-row">
                          <span className="dot" style={{ background: d.category ? CATEGORY[d.category].color : "var(--text-3)" }} />
                          <span style={{ flex: 1, textTransform: "capitalize" }}>{d.label.replace("_", " ")}</span>
                          <span className="faint" style={{ fontSize: 11.5 }}>{d.source}</span>
                          <b className="tnum">{(d.conf * 100).toFixed(0)}%</b>
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
              )}

              {committed && result?.issue && (
                <Card className="outcome">
                  <div className="card-body row" style={{ gap: 16, padding: 18 }}>
                    <span className="outcome-icon" data-created={result.created}>
                      {result.created ? <PlusCircle /> : <GitMerge />}
                    </span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600 }}>
                        {result.created ? "New master issue opened" : `Merged as report ${result.issue.report_count} of an existing issue`}
                      </div>
                      <div className="faint" style={{ fontSize: 12.5 }}>
                        {result.issue.code} · {result.issue.title} · {result.issue.department}
                        {result.issue.assignee ? ` · assigned to ${result.issue.assignee}` : ""}
                      </div>
                    </div>
                    <BandBadge score={result.issue.priority} />
                    <b style={{ fontSize: 22 }}>{Math.round(result.issue.priority)}</b>
                    <Link to={`/issues/${result.issue.code}`} className="btn primary">
                      Open <ArrowUpRight />
                    </Link>
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
