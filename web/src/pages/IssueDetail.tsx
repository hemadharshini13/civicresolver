import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Clock3,
  GitMerge,
  Hammer,
  Inbox,
  MessageSquarePlus,
  PlusCircle,
  RefreshCw,
  Smartphone,
  StickyNote,
  UserCheck,
  Phone,
  Globe,
  Undo2,
} from "lucide-react";
import { api, type Issue, type Report, type Status } from "../lib/api";
import { BAND, CATEGORY, CHANNEL, bandOf, dateTime, duration, metres, pct, relTime } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { CityMap } from "../components/CityMap";
import { DetectionImage } from "../components/DetectionImage";
import { BandBadge, Card, CardHead, CategoryChip, Empty, Skeleton, StatusBadge, VerificationBadge, useToast } from "../components/ui";

const EVENT_ICON: Record<string, typeof Inbox> = { created: PlusCircle, merged: GitMerge, status: RefreshCw, assigned: UserCheck, note: StickyNote };
const CHANNEL_ICON: Record<string, typeof Globe> = { web: Globe, mobile: Smartphone, call_centre: Phone, operator: Building2 };

const NEXT: Partial<Record<Status, { to: Status; label: string; icon: typeof Inbox }[]>> = {
  new: [{ to: "triaged", label: "Mark triaged", icon: CheckCircle2 }],
  triaged: [{ to: "in_progress", label: "Start work", icon: Hammer }],
  assigned: [{ to: "in_progress", label: "Start work", icon: Hammer }],
  in_progress: [{ to: "resolved", label: "Mark resolved", icon: CheckCircle2 }],
  resolved: [{ to: "triaged", label: "Reopen", icon: Undo2 }],
};

function ScoreBreakdown({ issue }: { issue: Issue }) {
  const f = issue.priority_factors ?? {};
  const keys = Object.keys(f).sort((a, b) => f[b].points - f[a].points);
  const band = bandOf(issue.priority);
  const maxW = Math.max(0.01, ...keys.map((k) => f[k].weight));
  return (
    <Card>
      <CardHead title="Why this priority" sub="Each factor is normalised to 0 to 1, then weighted" />
      <div className="card-body">
        <div className="score-hero" style={{ ["--c" as string]: BAND[band].color }}>
          <div className="score-ring">
            <svg viewBox="0 0 64 64">
              <circle cx="32" cy="32" r="27" className="track" />
              <circle cx="32" cy="32" r="27" className="fill" style={{ strokeDasharray: `${(issue.priority / 100) * 169.6} 169.6` }} />
            </svg>
            <b>{Math.round(issue.priority)}</b>
          </div>
          <div>
            <BandBadge band={band} />
            <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>
              Recomputed on every merge, status change and weight update
            </div>
          </div>
        </div>
        <div className="factors">
          {keys.map((k, i) => (
            <div key={k} className="factor" style={{ animationDelay: `${i * 50}ms` }}>
              <div className="factor-head">
                <span>{f[k].label}</span>
                <span className="faint tnum">
                  {f[k].value.toFixed(2)} x {(f[k].weight * 100).toFixed(0)}%
                </span>
                <b className="tnum">+{f[k].points.toFixed(1)}</b>
              </div>
              <div className="factor-track">
                <span className="factor-cap" style={{ width: `${(f[k].weight / maxW) * 100}%` }} />
                <span className="factor-fill" style={{ width: `${(f[k].points / (maxW * 100)) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
        <div className="faint" style={{ fontSize: 11.5, marginTop: 10 }}>
          Lighter track shows the factor's maximum possible contribution.
        </div>
      </div>
    </Card>
  );
}

function ReportCard({ r, first }: { r: Report; first: boolean }) {
  const Icon = CHANNEL_ICON[r.channel] ?? Globe;
  const agree = r.vision_category && r.vision_category === r.text_category;
  return (
    <article className="report">
      <div className="report-head">
        <span className="mono">{r.code}</span>
        <span className="faint row" style={{ gap: 5 }}>
          <Icon size={13} /> {CHANNEL[r.channel] ?? r.channel}
        </span>
        <span className="faint">{dateTime(r.created_at)}</span>
        <span className="spacer" />
        {first ? <span className="chip">First report</span> : <span className="faint">{metres(r.distance_to_issue_m)} from centre</span>}
      </div>
      <p className="report-text">{r.text}</p>
      <div className={`report-body ${r.image_url ? "has-img" : ""}`}>
        {r.image_url && <DetectionImage src={r.image_url} detections={r.detections} compact />}
        <div className="report-ai">
          <div className="ai-row">
            <span className="faint">Text model</span>
            <CategoryChip category={r.text_category} subtle />
            <span className="tnum">{pct(r.text_confidence, 1)}</span>
          </div>
          <div className="ai-row">
            <span className="faint">Vision model</span>
            {r.vision_category ? <CategoryChip category={r.vision_category} subtle /> : <span className="faint">{r.image_url ? "nothing detected" : "no photo"}</span>}
            {r.vision_confidence != null && <span className="tnum">{pct(r.vision_confidence, 1)}</span>}
          </div>
          <div className="ai-row">
            <span className="faint">Verdict</span>
            <VerificationBadge v={r.verification} />
            {agree && <span className="faint">modalities agree</span>}
          </div>
          {r.urgency_terms.length > 0 && (
            <div className="ai-row">
              <span className="faint">Urgency cues</span>
              <span className="terms">
                {r.urgency_terms.slice(0, 4).map((t) => (
                  <span key={t} className="term">
                    {t}
                  </span>
                ))}
              </span>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

export default function IssueDetail() {
  const { code = "" } = useParams();
  const toast = useToast();
  const issue = useAsync(() => api.issue(code), [code]);
  const meta = useAsync(() => api.meta(), []);
  const settings = useAsync(() => api.settings(), []);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const i = issue.data;

  const patch = async (body: Parameters<typeof api.updateIssue>[1], msg: string) => {
    setBusy(true);
    try {
      const prev = i?.priority;
      const next = await api.updateIssue(code, body);
      issue.setData(next);
      toast({ title: msg, body: prev !== undefined && Math.round(prev) !== Math.round(next.priority) ? `Priority ${Math.round(prev)} to ${Math.round(next.priority)}` : undefined });
    } catch (e) {
      toast({ title: "Update failed", body: String(e), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (issue.error) {
    return (
      <div className="page">
        <Empty title="Issue not found">
          <Link to="/issues" className="btn" style={{ marginTop: 10 }}>
            Back to queue
          </Link>
        </Empty>
      </div>
    );
  }

  return (
    <div className="page">
      <Link to="/issues" className="back-link">
        <ArrowLeft size={14} /> Issue queue
      </Link>
      {!i ? (
        <div className="stack">
          <Skeleton h={28} w="40%" />
          <Skeleton h={300} />
        </div>
      ) : (
        <>
          <div className="page-head issue-head">
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 10, marginBottom: 8 }}>
                <span className="mono faint">{i.code}</span>
                <CategoryChip category={i.category} />
                <StatusBadge status={i.status} />
                <VerificationBadge v={i.verification} />
              </div>
              <h1 className="page-title">
                {i.title} <span className="faint" style={{ fontWeight: 400 }}>in {i.locality}</span>
              </h1>
              <p className="page-sub">
                Ward {i.ward}, {i.zone} zone · {i.department} · open {duration(i.first_reported_at, i.resolved_at)} · last report{" "}
                {relTime(i.last_reported_at)}
              </p>
            </div>
            <div className="row" style={{ flexWrap: "wrap", justifyContent: "flex-end" }}>
              <select
                className="select"
                style={{ width: 190 }}
                value={i.assignee ?? ""}
                disabled={busy}
                onChange={(e) => patch({ assignee: e.target.value }, e.target.value ? `Assigned to ${e.target.value}` : "Unassigned")}
              >
                <option value="">Unassigned</option>
                {meta.data?.crews[i.category].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              {NEXT[i.status]?.map((n) => (
                <button key={n.to} className="btn primary" disabled={busy} onClick={() => patch({ status: n.to }, n.label)}>
                  <n.icon /> {n.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid g-7-5">
            <div className="stack">
              <Card spot={false}>
                <CardHead title={`Citizen reports (${i.report_count})`} sub={`Merged within ${settings.data?.cluster_radius_m ?? 100} m of the issue centre`} />
                <div className="card-body" style={{ paddingTop: 6 }}>
                  {i.reports?.map((r, idx) => (
                    <ReportCard key={r.code} r={r} first={idx === (i.reports?.length ?? 0) - 1} />
                  ))}
                </div>
              </Card>
            </div>

            <div className="stack">
              <Card spot={false} style={{ overflow: "hidden" }}>
                <div className="issue-map">
                  <CityMap
                    center={[i.lat, i.lon]}
                    zoom={17}
                    issues={[i]}
                    selected={i.code}
                    radius={settings.data?.cluster_radius_m}
                    reports={i.reports}
                    pois={meta.data?.pois}
                    hoverTooltips={false}
                  />
                </div>
                <div className="card-foot">
                  <span className="mono">
                    {i.lat.toFixed(5)}, {i.lon.toFixed(5)}
                  </span>
                  <span className="spacer" />
                  {i.nearest_poi && (
                    <span>
                      {i.nearest_poi.name} · {metres(i.nearest_poi.distance_m)}
                    </span>
                  )}
                </div>
              </Card>
              <ScoreBreakdown issue={i} />
              <Card>
                <CardHead title="Timeline" />
                <div className="card-body">
                  <form
                    className="note-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!note.trim()) return;
                      patch({ note: note.trim() }, "Note added").then(() => setNote(""));
                    }}
                  >
                    <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add an internal note for the crew" maxLength={240} />
                    <button className="btn" disabled={!note.trim() || busy}>
                      <MessageSquarePlus /> Add
                    </button>
                  </form>
                  <ol className="timeline">
                    {i.events?.map((e, idx) => {
                      const Icon = e.kind === "status" && e.message.endsWith("resolved") ? CheckCircle2 : EVENT_ICON[e.kind] ?? Clock3;
                      return (
                        <li key={idx} data-kind={e.kind}>
                          <span className="tl-icon">
                            <Icon size={13} />
                          </span>
                          <div>
                            <div>{e.message}</div>
                            <div className="faint" style={{ fontSize: 12 }}>
                              {e.actor} · {dateTime(e.created_at)}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </Card>
            </div>
          </div>
          <p className="footnote">
            Category colour key: {Object.entries(CATEGORY).map(([k]) => <CategoryChip key={k} category={k as never} subtle />)}
          </p>
        </>
      )}
    </div>
  );
}
