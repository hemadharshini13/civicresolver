import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, Building2, Layers, MapPin, X } from "lucide-react";
import { api, type Band, type Category } from "../lib/api";
import { BAND, BAND_KEYS, CATEGORY, CATEGORY_KEYS, bandOf, dateTime, metres, relTime } from "../lib/format";
import { useAsync, useInterval } from "../lib/hooks";
import { CityMap, MapZoom } from "../components/CityMap";
import { BandBadge, CategoryChip, PriorityMeter, Segmented, Skeleton, StatusBadge, VerificationBadge } from "../components/ui";

export default function MapView() {
  const [params, setParams] = useSearchParams();
  const meta = useAsync(() => api.meta(), []);
  const settings = useAsync(() => api.settings(), []);
  const [scope, setScope] = useState<"open" | "resolved" | "all">("open");
  const issues = useAsync(() => api.issues({ status: scope === "all" ? undefined : scope, limit: 1000 }), [scope]);
  const [cats, setCats] = useState<Set<Category>>(new Set(CATEGORY_KEYS));
  const [bands, setBands] = useState<Set<Band>>(new Set(BAND_KEYS));
  const [showPoi, setShowPoi] = useState(true);
  const selected = params.get("issue");
  const detail = useAsync(() => (selected ? api.issue(selected) : Promise.resolve(null)), [selected]);
  useInterval(() => issues.reload(), 30000);

  const visible = useMemo(
    () => (issues.data?.items ?? []).filter((i) => cats.has(i.category) && bands.has(bandOf(i.priority))),
    [issues.data, cats, bands]
  );
  const toggle = <T,>(set: Set<T>, v: T, apply: (s: Set<T>) => void) => {
    const n = new Set(set);
    n.has(v) ? n.delete(v) : n.add(v);
    apply(n);
  };
  const select = (code: string | null) => {
    const p = new URLSearchParams(params);
    code ? p.set("issue", code) : p.delete("issue");
    setParams(p, { replace: true });
  };
  const sel = detail.data;
  const center: [number, number] = meta.data?.city.center ?? [11.0168, 76.9558];

  return (
    <div className="mapview">
      <CityMap
        center={center}
        zoom={13}
        issues={visible}
        selected={selected}
        onSelect={select}
        radius={settings.data?.cluster_radius_m}
        reports={sel?.reports}
        pois={showPoi ? meta.data?.pois : undefined}
        flyTo={sel ? [sel.lat, sel.lon] : null}
        flyZoom={16}
        dimOthers
      >
        <MapZoom />
      </CityMap>

      {/* ---------------------------------------------------------- left panel */}
      <aside className="map-panel">
        <div className="map-panel-head">
          <div>
            <h2 style={{ fontSize: 15 }}>Live issue map</h2>
            <div className="faint" style={{ fontSize: 12 }}>
              {issues.data ? `${visible.length} of ${issues.data.total} master issues shown` : "Loading"}
            </div>
          </div>
        </div>
        <div className="map-panel-filters">
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: "open", label: "Open" },
              { value: "resolved", label: "Resolved" },
              { value: "all", label: "All" },
            ]}
          />
          <div className="filter-chips">
            {CATEGORY_KEYS.map((c) => (
              <button
                key={c}
                className="fchip"
                aria-pressed={cats.has(c)}
                style={{ ["--c" as string]: CATEGORY[c].color }}
                onClick={() => toggle(cats, c, setCats)}
              >
                <i />
                {CATEGORY[c].short}
              </button>
            ))}
          </div>
          <div className="filter-chips">
            {BAND_KEYS.map((b) => (
              <button
                key={b}
                className="fchip"
                aria-pressed={bands.has(b)}
                style={{ ["--c" as string]: BAND[b].color }}
                onClick={() => toggle(bands, b, setBands)}
              >
                <i className="round" />
                {BAND[b].label}
              </button>
            ))}
          </div>
        </div>
        <div className="map-panel-list">
          {issues.loading && !issues.data
            ? Array.from({ length: 8 }, (_, i) => <Skeleton key={i} h={44} style={{ margin: "6px 0" }} />)
            : [...visible]
                .sort((a, b) => b.priority - a.priority)
                .slice(0, 80)
                .map((i) => (
                  <button key={i.code} className={`map-item ${selected === i.code ? "on" : ""}`} onClick={() => select(i.code)}>
                    <span className="map-item-bar" style={{ background: BAND[bandOf(i.priority)].color }} />
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span className="cell-title ellipsis">{i.title}</span>
                      <span className="cell-sub ellipsis">
                        {i.locality} · {i.report_count} report{i.report_count > 1 ? "s" : ""} · {relTime(i.last_reported_at)}
                      </span>
                    </span>
                    <span className="map-item-score tnum">{Math.round(i.priority)}</span>
                  </button>
                ))}
        </div>
        <div className="map-panel-foot">
          <button className="btn ghost sm" onClick={() => setShowPoi((s) => !s)} aria-pressed={showPoi}>
            {showPoi ? <Building2 /> : <Layers />}
            {showPoi ? "Hide" : "Show"} critical infrastructure
          </button>
        </div>
      </aside>

      {/* ---------------------------------------------------------- detail card */}
      {selected && (
        <div className="map-detail card" key={selected}>
          {!sel ? (
            <div className="card-body">
              <Skeleton h={18} w="60%" />
              <Skeleton h={120} style={{ marginTop: 14 }} />
            </div>
          ) : (
            <>
              {sel.cover_image && (
                <div className="map-detail-img">
                  <img src={sel.cover_image} alt="" />
                </div>
              )}
              <div className="card-body">
                <div className="row" style={{ marginBottom: 8 }}>
                  <span className="mono faint">{sel.code}</span>
                  <button className="btn ghost sm icon" style={{ marginLeft: "auto" }} onClick={() => select(null)} aria-label="Close">
                    <X />
                  </button>
                </div>
                <h3 style={{ fontSize: 16 }}>{sel.title}</h3>
                <div className="row" style={{ marginTop: 8, flexWrap: "wrap", gap: 8 }}>
                  <CategoryChip category={sel.category} />
                  <StatusBadge status={sel.status} />
                  <VerificationBadge v={sel.verification} />
                </div>
                <div className="map-detail-score">
                  <div>
                    <div className="eyebrow">Priority</div>
                    <div className="row" style={{ gap: 8, marginTop: 2 }}>
                      <b style={{ fontSize: 26, letterSpacing: "-0.03em" }}>{Math.round(sel.priority)}</b>
                      <BandBadge score={sel.priority} />
                    </div>
                  </div>
                  <div style={{ flex: 1 }}>
                    <PriorityMeter score={sel.priority} />
                  </div>
                </div>
                <dl className="kv">
                  <dt>Location</dt>
                  <dd>
                    {sel.locality}, Ward {sel.ward}
                  </dd>
                  <dt>Reports merged</dt>
                  <dd>
                    {sel.report_count} within {settings.data?.cluster_radius_m ?? 100} m
                  </dd>
                  <dt>First reported</dt>
                  <dd>{dateTime(sel.first_reported_at)}</dd>
                  <dt>Department</dt>
                  <dd>{sel.department}</dd>
                  {sel.nearest_poi && (
                    <>
                      <dt>Nearest critical site</dt>
                      <dd>
                        {sel.nearest_poi.name} <span className="faint">{metres(sel.nearest_poi.distance_m)}</span>
                      </dd>
                    </>
                  )}
                </dl>
                <Link to={`/issues/${sel.code}`} className="btn primary" style={{ width: "100%", marginTop: 14 }}>
                  Open issue <ArrowUpRight />
                </Link>
              </div>
            </>
          )}
        </div>
      )}

      <div className="map-legend">
        <span className="eyebrow">Priority</span>
        {BAND_KEYS.map((b) => (
          <span key={b} className="band" data-band={b}>
            <i />
            {BAND[b].label}
          </span>
        ))}
        <span className="map-legend-sep" />
        <span className="row" style={{ gap: 6 }}>
          <MapPin size={13} /> Size = reports merged
        </span>
      </div>
    </div>
  );
}
