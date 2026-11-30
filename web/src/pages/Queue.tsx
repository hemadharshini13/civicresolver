import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDownWideNarrow, ArrowUpRight, Download, MapPinned, Search, UserPlus } from "lucide-react";
import { api, type Issue } from "../lib/api";
import { BAND, CATEGORY, CATEGORY_KEYS, bandOf, duration, relTime } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { CategoryChip, Empty, PriorityMeter, Segmented, Skeleton, StatusBadge, VerificationBadge, useToast, BandBadge } from "../components/ui";

const TABS = [
  { value: "open", label: "Open" },
  { value: "new", label: "Needs review" },
  { value: "assigned,triaged", label: "Queued" },
  { value: "in_progress", label: "In progress" },
  { value: "resolved", label: "Resolved" },
] as const;
type Tab = (typeof TABS)[number]["value"];

const SORTS = [
  { value: "priority", label: "Priority" },
  { value: "recent", label: "Latest report" },
  { value: "reports", label: "Most reports" },
  { value: "oldest", label: "Oldest" },
];

function exportCsv(items: Issue[]) {
  const head = ["code", "title", "category", "status", "priority", "band", "reports", "locality", "ward", "zone", "assignee", "first_reported_at"];
  const rows = items.map((i) =>
    [i.code, i.title, i.category, i.status, i.priority, bandOf(i.priority), i.report_count, i.locality, i.ward, i.zone, i.assignee ?? "", i.first_reported_at]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(",")
  );
  const blob = new Blob([[head.join(","), ...rows].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `civicresolver-issues-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

export default function Queue() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const tab = (params.get("status") as Tab) || "open";
  const category = params.get("category") || "";
  const zone = params.get("zone") || "";
  const sort = params.get("sort") || "priority";
  const [q, setQ] = useState(params.get("q") || "");
  const [debounced, setDebounced] = useState(q);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 220);
    return () => clearTimeout(t);
  }, [q]);

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    v ? p.set(k, v) : p.delete(k);
    setParams(p, { replace: true });
  };

  const list = useAsync(
    () => api.issues({ status: tab, category: category || undefined, zone: zone || undefined, sort, q: debounced || undefined, limit: 300 }),
    [tab, category, zone, sort, debounced]
  );
  const counts = useAsync(async () => {
    const res = await Promise.all(TABS.map((t) => api.issues({ status: t.value, limit: 1 })));
    return Object.fromEntries(TABS.map((t, i) => [t.value, res[i].total]));
  }, [list.data]);
  const meta = useAsync(() => api.meta(), []);

  const assign = async (i: Issue, crew: string) => {
    try {
      await api.updateIssue(i.code, { assignee: crew });
      toast({ title: `${i.code} assigned`, body: `${crew} notified via dispatch` });
      list.reload();
    } catch (e) {
      toast({ title: "Assignment failed", body: String(e), kind: "error" });
    }
  };

  const items = list.data?.items ?? [];
  const summary = useMemo(() => {
    const crit = items.filter((i) => bandOf(i.priority) === "critical").length;
    const reports = items.reduce((a, i) => a + i.report_count, 0);
    return { crit, reports };
  }, [items]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Issue queue</h1>
          <p className="page-sub">
            Master issues ranked by the priority engine. Each row may represent many citizen reports merged by location.
          </p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => exportCsv(items)} disabled={!items.length}>
            <Download /> Export CSV
          </button>
          <button className="btn" onClick={() => nav("/map")}>
            <MapPinned /> Map view
          </button>
        </div>
      </div>

      <div className="card" style={{ overflow: "hidden" }}>
        <div className="queue-toolbar">
          <Segmented<Tab> value={tab} onChange={(v) => set("status", v === "open" ? "" : v)} options={TABS.map((t) => ({ ...t, count: counts.data?.[t.value] }))} />
          <div className="spacer" />
          <div className="input-icon" style={{ width: 240 }}>
            <Search />
            <input className="input" style={{ height: 30 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Code, title or locality" />
          </div>
          <select className="select sm" style={{ width: 160 }} value={category} onChange={(e) => set("category", e.target.value)}>
            <option value="">All categories</option>
            {CATEGORY_KEYS.map((c) => (
              <option key={c} value={c}>
                {CATEGORY[c].label}
              </option>
            ))}
          </select>
          <select className="select sm" style={{ width: 120 }} value={zone} onChange={(e) => set("zone", e.target.value)}>
            <option value="">All zones</option>
            {["Central", "North", "South", "East", "West"].map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
          <div className="row" style={{ gap: 6 }}>
            <ArrowDownWideNarrow size={15} className="faint" />
            <select className="select sm" style={{ width: 130 }} value={sort} onChange={(e) => set("sort", e.target.value === "priority" ? "" : e.target.value)}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="queue-summary">
          <span>
            <b className="tnum">{list.data?.total ?? "..."}</b> issues
          </span>
          <span>
            <b className="tnum">{summary.reports}</b> underlying reports
          </span>
          <span>
            <b className="tnum" style={{ color: summary.crit ? "var(--bad-ink)" : undefined }}>
              {summary.crit}
            </b>{" "}
            critical
          </span>
        </div>
        <div className="table-wrap" style={{ maxHeight: "calc(100vh - 290px)" }}>
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 180 }}>Priority</th>
                <th>Issue</th>
                <th>Location</th>
                <th className="num">Reports</th>
                <th>Evidence</th>
                <th>Status</th>
                <th>Owner</th>
                <th className="num">Age</th>
                <th style={{ width: 92 }} />
              </tr>
            </thead>
            <tbody>
              {list.loading && !list.data &&
                Array.from({ length: 10 }, (_, i) => (
                  <tr key={i}>
                    <td colSpan={9}>
                      <Skeleton h={28} />
                    </td>
                  </tr>
                ))}
              {items.map((i, idx) => {
                const band = bandOf(i.priority);
                const age = (Date.now() - new Date(i.first_reported_at).getTime()) / 3_600_000;
                const breach = i.status !== "resolved" && age > 72 && (band === "critical" || band === "high");
                return (
                  <tr
                    key={i.code}
                    className="clickable"
                    style={{ ["--row-c" as string]: BAND[band].color, animationDelay: `${Math.min(idx, 20) * 18}ms` }}
                    onClick={() => nav(`/issues/${i.code}`)}
                  >
                    <td>
                      <PriorityMeter score={i.priority} />
                      <div style={{ marginTop: 4, marginLeft: 40 }}>
                        <BandBadge band={band} />
                      </div>
                    </td>
                    <td style={{ maxWidth: 300 }}>
                      <div className="cell-title ellipsis">{i.title}</div>
                      <div className="cell-sub row" style={{ gap: 8 }}>
                        <span className="mono">{i.code}</span>
                        <CategoryChip category={i.category} subtle />
                      </div>
                    </td>
                    <td>
                      <div>{i.locality}</div>
                      <div className="cell-sub">
                        Ward {i.ward} · {i.zone}
                      </div>
                    </td>
                    <td className="num">
                      <span className="report-count" data-multi={i.report_count > 1}>
                        {i.report_count}
                      </span>
                    </td>
                    <td>
                      <VerificationBadge v={i.verification} />
                    </td>
                    <td>
                      <StatusBadge status={i.status} />
                    </td>
                    <td>
                      <div className="ellipsis" style={{ maxWidth: 170 }}>{i.assignee ?? <span className="faint">Unassigned</span>}</div>
                      <div className="cell-sub ellipsis" style={{ maxWidth: 170 }}>{i.department}</div>
                    </td>
                    <td className="num">
                      <div className={breach ? "sla-breach" : ""}>{duration(i.first_reported_at, i.resolved_at)}</div>
                      <div className="cell-sub">{relTime(i.last_reported_at)}</div>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="row-actions">
                        {!i.assignee && i.status !== "resolved" && meta.data && (
                          <div className="assign-menu">
                            <button className="btn sm icon" title="Assign crew">
                              <UserPlus />
                            </button>
                            <div className="assign-pop">
                              <div className="eyebrow" style={{ padding: "6px 10px" }}>
                                Assign to
                              </div>
                              {meta.data.crews[i.category].map((c) => (
                                <button key={c} onClick={() => assign(i, c)}>
                                  {c}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        <button className="btn sm icon" title="Open" onClick={() => nav(`/issues/${i.code}`)}>
                          <ArrowUpRight />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {list.data && items.length === 0 && (
            <Empty title="No issues match these filters">Try widening the status tab or clearing the search.</Empty>
          )}
        </div>
      </div>
    </div>
  );
}
