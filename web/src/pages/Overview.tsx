import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Camera,
  Clock3,
  GitMerge,
  Inbox,
  MapPin,
  Siren,
  UserCheck,
  CheckCircle2,
  PlusCircle,
  StickyNote,
  RefreshCw,
} from "lucide-react";
import { api } from "../lib/api";
import { BAND, BAND_KEYS, CATEGORY, minutes, pct, relTime } from "../lib/format";
import { useAsync, useInterval } from "../lib/hooks";
import { BarList, Heatmap, LineChart, SegmentedBar, Sparkline } from "../components/charts";
import { BandBadge, Card, CardHead, CategoryChip, CountUp, Delta, PriorityMeter, Segmented, Skeleton, StatusBadge } from "../components/ui";

const EVENT_ICON: Record<string, typeof Inbox> = {
  created: PlusCircle,
  merged: GitMerge,
  status: RefreshCw,
  assigned: UserCheck,
  note: StickyNote,
};

const shortDate = (d: string) => new Date(d + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" });

export default function Overview() {
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const ov = useAsync(() => api.overview(+days), [days]);
  const queue = useAsync(() => api.issues({ status: "open", sort: "priority", limit: 7 }), []);
  const nav = useNavigate();
  useInterval(() => {
    ov.reload();
    queue.reload();
  }, 45000);

  const d = ov.data;
  const k = d?.kpis;
  // today is still accumulating; plot complete days only so the line doesn't fake a drop
  const series = (d?.series ?? []).slice(0, -1);
  const last14 = (key: "reports" | "merged" | "resolved" | "issues" | "verified") => series.slice(-14).map((s) => s[key]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Operations overview</h1>
          <p className="page-sub">
            Coimbatore City Municipal Corporation · intake, deduplication and resolution across all zones
          </p>
        </div>
        <div className="row">
          <span className="faint" style={{ fontSize: 12 }}>
            {d ? `Updated ${relTime(d.generated_at)}` : ""}
          </span>
          <Segmented
            value={days}
            onChange={setDays}
            options={[
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
            ]}
          />
        </div>
      </div>

      {/* ------------------------------------------------------------ hero row */}
      <div className="grid g-hero">
        <Card className="hero-card">
          <div className="card-body" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="row">
              <span className="stat-label">
                <Inbox size={14} /> Open master issues
              </span>
              <Link to="/issues" className="btn ghost sm" style={{ marginLeft: "auto" }}>
                Queue <ArrowRight />
              </Link>
            </div>
            <div className="row" style={{ alignItems: "flex-end", gap: 18 }}>
              <div className="hero-figure">{k ? <CountUp value={k.open_issues} /> : <Skeleton h={52} w={110} />}</div>
              {k && (
                <div className="hero-aside">
                  <div>
                    <b className="tnum">{k.critical_open}</b> critical
                  </div>
                  <div>
                    <b className="tnum" style={{ color: k.sla_breaches ? "var(--bad-ink)" : undefined }}>{k.sla_breaches}</b> past 72 h SLA
                  </div>
                </div>
              )}
            </div>
            {d ? (
              <SegmentedBar
                parts={BAND_KEYS.map((b) => ({
                  key: b,
                  label: BAND[b].label,
                  value: d.bands[b],
                  color: BAND[b].color,
                  ink: b === "medium" || b === "high" ? "#0b0b0b" : "#fff",
                }))}
              />
            ) : (
              <Skeleton h={28} />
            )}
          </div>
        </Card>

        <Card className="stat" lift>
          <span className="stat-label">
            <MapPin /> Reports received
          </span>
          <div className="stat-value">{k ? <CountUp value={k.reports} /> : <Skeleton h={30} w={70} />}</div>
          <div className="stat-meta">{k && <Delta cur={k.reports} prev={k.reports_prev} neutral />}</div>
          <div className="stat-spark">{d && <Sparkline values={last14("reports")} />}</div>
        </Card>

        <Card className="stat" lift>
          <span className="stat-label">
            <GitMerge /> Duplicates merged
          </span>
          <div className="stat-value">
            {k ? (
              <>
                <CountUp value={k.merged} />
                <small>{pct(k.dedup_rate)} of intake</small>
              </>
            ) : (
              <Skeleton h={30} w={70} />
            )}
          </div>
          <div className="stat-meta">Work orders avoided by spatial clustering</div>
          <div className="stat-spark">{d && <Sparkline values={last14("merged")} />}</div>
        </Card>

        <Card className="stat" lift>
          <span className="stat-label">
            <Camera /> Photo verification
          </span>
          <div className="stat-value">
            {k ? (
              k.verification_rate !== null ? (
                <>
                  <CountUp value={k.verification_rate * 100} decimals={1} />
                  <small>%</small>
                </>
              ) : (
                "n/a"
              )
            ) : (
              <Skeleton h={30} w={70} />
            )}
          </div>
          <div className="stat-meta">{k && `${pct(k.photo_rate)} of reports include a photo`}</div>
          <div className="stat-spark">
            {d && <Sparkline values={last14("verified")} />}
          </div>
        </Card>

        <Card className="stat" lift>
          <span className="stat-label">
            <Clock3 /> Median time to dispatch
          </span>
          <div className="stat-value">
            {k ? (
              <>
                {minutes(k.median_dispatch_min).value}
                <small>{minutes(k.median_dispatch_min).unit}</small>
              </>
            ) : (
              <Skeleton h={30} w={70} />
            )}
          </div>
          <div className="stat-meta">
            {k && `${pct(k.auto_dispatch_rate)} auto-dispatched · resolution median ${k.median_resolution_h?.toFixed(0) ?? "n/a"} h`}
          </div>
          <div className="stat-spark">{d && <Sparkline values={last14("resolved")} />}</div>
        </Card>
      </div>

      {/* ------------------------------------------------------------ trend + queue */}
      <div className="grid g-7-5" style={{ marginTop: 14 }}>
        <Card>
          <CardHead title="Intake and resolution" sub="Daily citizen reports against master issues opened and closed, complete days">
            <span className="legend">
              <span className="legend-item">
                <i style={{ background: "var(--cat-street)" }} />
                Reports
              </span>
              <span className="legend-item">
                <i style={{ background: "var(--accent)" }} />
                New issues
              </span>
              <span className="legend-item">
                <i style={{ background: "var(--good)" }} />
                Resolved
              </span>
            </span>
          </CardHead>
          <div className="card-body">
            {d ? (
              <LineChart
                height={330}
                labels={series.map((s) => s.date)}
                xFormat={shortDate}
                series={[
                  { key: "r", label: "Reports", color: "var(--cat-street)", values: series.map((s) => s.reports), area: true },
                  { key: "i", label: "New issues", color: "var(--accent)", values: series.map((s) => s.issues) },
                  { key: "x", label: "Resolved", color: "var(--good)", values: series.map((s) => s.resolved) },
                ]}
              />
            ) : (
              <Skeleton h={330} />
            )}
          </div>
        </Card>

        <Card>
          <CardHead title="Priority queue" sub="Highest scoring open issues">
            <Link to="/issues" className="btn ghost sm">
              View all <ArrowRight />
            </Link>
          </CardHead>
          <div className="card-body" style={{ paddingTop: 6 }}>
            <div className="list">
              {queue.data
                ? queue.data.items.map((i) => (
                    <button
                      key={i.code}
                      className="list-row"
                      style={{ gridTemplateColumns: "1fr 120px 14px", textAlign: "left" }}
                      onClick={() => nav(`/issues/${i.code}`)}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div className="row" style={{ gap: 8 }}>
                          <span className="cell-title" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {i.title}
                          </span>
                          {i.report_count > 1 && <span className="faint tnum" style={{ fontSize: 12 }}>x{i.report_count}</span>}
                        </div>
                        <div className="cell-sub">
                          <span className="mono">{i.code}</span> · {i.locality} · {relTime(i.first_reported_at)}
                        </div>
                      </div>
                      <PriorityMeter score={i.priority} />
                      <ArrowRight size={14} className="go" />
                    </button>
                  ))
                : Array.from({ length: 6 }, (_, j) => <Skeleton key={j} h={38} style={{ margin: "8px 0" }} />)}
            </div>
          </div>
        </Card>
      </div>

      {/* ------------------------------------------------------------ breakdowns */}
      <div className="grid g-3" style={{ marginTop: 14 }}>
        <Card>
          <CardHead title="Open issues by category" sub="Average priority shown under each bar" />
          <div className="card-body">
            {d ? (
              <BarList
                rows={d.by_category.map((c) => ({
                  key: c.category,
                  label: <CategoryChip category={c.category} subtle />,
                  value: c.open,
                  color: CATEGORY[c.category].color,
                  sub: `${c.reports} reports in window · avg priority ${c.avg_priority}`,
                }))}
              />
            ) : (
              <Skeleton h={180} />
            )}
          </div>
        </Card>

        <Card>
          <CardHead title="When reports arrive" sub="Reports by weekday and hour" />
          <div className="card-body">{d ? <Heatmap data={d.heatmap} /> : <Skeleton h={180} />}</div>
        </Card>

        <Card>
          <CardHead title="Zone load" sub="Open issues and critical count per zone" />
          <div className="card-body" style={{ paddingTop: 4 }}>
            <table className="table compact">
              <thead>
                <tr>
                  <th>Zone</th>
                  <th className="num">Open</th>
                  <th className="num">Critical</th>
                  <th style={{ width: "42%" }}>Avg priority</th>
                </tr>
              </thead>
              <tbody>
                {d?.by_zone.map((z) => (
                  <tr key={z.zone} className="clickable" onClick={() => nav(`/issues?zone=${z.zone}`)}>
                    <td className="cell-title">{z.zone}</td>
                    <td className="num">{z.open}</td>
                    <td className="num" style={{ color: z.critical ? "var(--bad-ink)" : "var(--text-3)" }}>
                      {z.critical}
                    </td>
                    <td>
                      <PriorityMeter score={z.avg_priority} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <div className="grid g-5-7" style={{ marginTop: 14 }}>
        <Card>
          <CardHead title="Workflow" sub="Issues by lifecycle state, all time" />
          <div className="card-body">
            {d && (
              <div className="flow">
                {(["new", "triaged", "assigned", "in_progress", "resolved"] as const).map((s, idx, arr) => (
                  <div key={s} className="flow-step" style={{ animationDelay: `${idx * 60}ms` }}>
                    <StatusBadge status={s} />
                    <div className="flow-n tnum">{d.status[s]}</div>
                    {idx < arr.length - 1 && <ArrowRight size={14} className="flow-arrow" />}
                  </div>
                ))}
              </div>
            )}
            <div className="divider" />
            <div className="callout">
              <Siren />
              <span>
                Issues scoring 55 or above are auto-assigned to the on-duty crew once the pipeline is confident. Anything with a photo
                mismatch or low text confidence stays in <b>New</b> for a duty officer.
              </span>
            </div>
          </div>
        </Card>

        <Card>
          <CardHead title="Live activity" sub="Pipeline and crew events across the city" />
          <div className="card-body" style={{ paddingTop: 4 }}>
            <div className="feed">
              {d?.activity.map((a, idx) => {
                const Icon = a.kind === "status" && a.message.endsWith("resolved") ? CheckCircle2 : EVENT_ICON[a.kind] ?? Inbox;
                return (
                  <Link key={idx} to={`/issues/${a.issue_code}`} className="feed-row" data-kind={a.kind}>
                    <span className="feed-icon">
                      <Icon size={14} />
                    </span>
                    <span className="feed-text">
                      <b>{a.issue_title}</b> <span className="mono faint">{a.issue_code}</span>
                      <span className="feed-msg">{a.message}</span>
                    </span>
                    <span className="feed-time faint">{relTime(a.created_at)}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </Card>
      </div>
      <p className="footnote">
        Priority bands: <BandBadge band="critical" /> 75+ <BandBadge band="high" /> 55 to 74 <BandBadge band="medium" /> 35 to 54{" "}
        <BandBadge band="low" /> below 35
      </p>
    </div>
  );
}
