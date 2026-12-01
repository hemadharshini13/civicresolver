import { useEffect, useMemo, type ReactNode } from "react";
import L from "leaflet";
import { Circle, CircleMarker, MapContainer, Marker, Pane, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import type { Issue, Poi, Report } from "../lib/api";
import { BAND, CATEGORY, bandOf } from "../lib/format";
import { useTheme } from "../lib/theme";

// Basemaps. With VITE_MAPTILER_KEY set (free tier, restrict it to your domain in the MapTiler
// dashboard) the MapTiler "Dataviz" styles are used; labels are baked into the tiles.
// Without a key, Esri's keyless canvas basemaps are used, with labels on their own layer.
const MAPTILER_KEY = import.meta.env.VITE_MAPTILER_KEY as string | undefined;
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas";
type Tiles = { base: string; labels?: string };
const TILES: Record<"dark" | "light", Tiles> = MAPTILER_KEY
  ? {
      dark: { base: `https://api.maptiler.com/maps/dataviz-dark/256/{z}/{x}/{y}{r}.png?key=${MAPTILER_KEY}` },
      light: { base: `https://api.maptiler.com/maps/dataviz/256/{z}/{x}/{y}{r}.png?key=${MAPTILER_KEY}` },
    }
  : {
      dark: { base: `${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, labels: `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}` },
      light: { base: `${ESRI}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, labels: `${ESRI}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}` },
    };
const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const ATTR = MAPTILER_KEY
  ? `<a href="https://www.maptiler.com/copyright/">&copy; MapTiler</a> ${OSM}`
  : `Tiles &copy; Esri, HERE, Garmin &middot; ${OSM}`;
const NATIVE_MAX = MAPTILER_KEY ? 19 : 16;

const CAT_GLYPH: Record<string, string> = {
  street_condition: '<path d="M4 20 9 4M20 20 15 4M12 6v2m0 4v2m0 4v2"/>',
  sanitation: '<path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"/>',
  illegal_parking: '<path d="M8 20V4h5a4 4 0 0 1 0 8H8"/>',
  blocked_road: '<path d="M3 9h18v6H3zM7 9l-3 6m8-6-3 6m8-6-3 6M6 15v5m12-5v5"/>',
};

/** Leaflet writes colours as SVG attributes, where var() is unreliable: resolve to the computed value. */
export function cssColor(v: string): string {
  if (!v.startsWith("var(")) return v;
  return getComputedStyle(document.documentElement).getPropertyValue(v.slice(4, -1)).trim() || "#888";
}

const iconCache = new Map<string, L.DivIcon>();
function issueIcon(issue: Issue, selected: boolean, dim: boolean) {
  const band = bandOf(issue.priority);
  const size = Math.round(Math.min(40, 22 + Math.sqrt(issue.report_count) * 4.2));
  const key = `${band}|${size}|${issue.category}|${selected}|${dim}|${issue.status}`;
  let icon = iconCache.get(key);
  if (!icon) {
    const resolved = issue.status === "resolved";
    icon = L.divIcon({
      className: "",
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      html: `<div class="pin ${selected ? "sel" : ""} ${dim ? "dim" : ""} ${resolved ? "resolved" : ""}" data-band="${band}" style="--s:${size}px;--c:${BAND[band].color}">
        ${band === "critical" && !resolved ? '<span class="pin-pulse"></span>' : ""}
        <span class="pin-core"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${CAT_GLYPH[issue.category]}</svg></span>
        ${issue.report_count > 1 ? `<span class="pin-count">${issue.report_count}</span>` : ""}
      </div>`,
    });
    iconCache.set(key, icon);
  }
  return icon;
}

const poiIcon = (kind: string) =>
  L.divIcon({
    className: "",
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: `<div class="poi" data-kind="${kind}">${kind === "hospital" ? "H" : kind === "school" ? "S" : kind === "transit" ? "T" : kind === "emergency" ? "E" : "C"}</div>`,
  });

function FlyTo({ target, zoom }: { target: [number, number] | null; zoom?: number }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo(target, zoom ?? Math.max(map.getZoom(), 15), { duration: 0.8 });
  }, [target?.[0], target?.[1]]);
  return null;
}

function ClickCapture({ onClick }: { onClick: (lat: number, lon: number) => void }) {
  useMapEvents({ click: (e) => onClick(e.latlng.lat, e.latlng.lng) });
  return null;
}

function InvalidateOnResize() {
  const map = useMap();
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

export function CityMap({
  center,
  zoom = 13,
  issues = [],
  selected,
  onSelect,
  radius,
  reports,
  pois,
  onMapClick,
  flyTo,
  flyZoom,
  children,
  hoverTooltips = true,
  dimOthers = false,
  className = "",
}: {
  center: [number, number];
  zoom?: number;
  issues?: Issue[];
  selected?: string | null;
  onSelect?: (code: string) => void;
  radius?: number;
  reports?: Report[];
  pois?: Poi[];
  onMapClick?: (lat: number, lon: number) => void;
  flyTo?: [number, number] | null;
  flyZoom?: number;
  children?: ReactNode;
  hoverTooltips?: boolean;
  dimOthers?: boolean;
  className?: string;
}) {
  const { theme } = useTheme();
  const accent = useMemo(() => cssColor("var(--accent)"), [theme]);
  const ring = useMemo(() => cssColor("var(--surface-1)"), [theme]);
  const sel = useMemo(() => issues.find((i) => i.code === selected), [issues, selected]);
  const ordered = useMemo(() => [...issues].sort((a, b) => a.priority - b.priority), [issues]);

  return (
    <MapContainer center={center} zoom={zoom} className={`citymap ${className}`} zoomControl={false} attributionControl preferCanvas={false}>
      <TileLayer key={theme} url={TILES[theme].base} attribution={ATTR} maxNativeZoom={NATIVE_MAX} maxZoom={19} />
      {TILES[theme].labels && (
        <Pane name="labels" style={{ zIndex: 380, pointerEvents: "none" }}>
          <TileLayer key={theme + "-l"} url={TILES[theme].labels!} maxNativeZoom={NATIVE_MAX} maxZoom={19} opacity={0.85} />
        </Pane>
      )}
      <InvalidateOnResize />
      {onMapClick && <ClickCapture onClick={onMapClick} />}
      <FlyTo target={flyTo ?? null} zoom={flyZoom} />
      {pois?.map((p) => (
        <Marker key={p.name} position={[p.lat, p.lon]} icon={poiIcon(p.kind)} zIndexOffset={-500}>
          <Tooltip direction="top" offset={[0, -8]} className="map-tip">
            <b>{p.name}</b>
            <div className="faint" style={{ textTransform: "capitalize" }}>{p.kind}</div>
          </Tooltip>
        </Marker>
      ))}
      {sel && radius && (
        <Circle
          center={[sel.lat, sel.lon]}
          radius={radius}
          pathOptions={{ color: accent, weight: 1.5, fillColor: accent, fillOpacity: 0.08 }}
        />
      )}
      {sel &&
        reports?.map((r) => (
          <Polyline key={r.code + "l"} positions={[[sel.lat, sel.lon], [r.lat, r.lon]]} pathOptions={{ color: accent, weight: 1, opacity: 0.55 }} />
        ))}
      {sel &&
        reports?.map((r) => (
          <CircleMarker
            key={r.code}
            center={[r.lat, r.lon]}
            radius={4}
            pathOptions={{ color: ring, weight: 2, fillColor: cssColor(CATEGORY[r.fused_category].color), fillOpacity: 1 }}
          >
            <Tooltip direction="top" className="map-tip">
              <b className="mono">{r.code}</b>
              <div className="faint">{r.distance_to_issue_m != null ? `${Math.round(r.distance_to_issue_m)} m from centre` : "first report"}</div>
            </Tooltip>
          </CircleMarker>
        ))}
      {ordered.map((i) => (
        <Marker
          key={i.code}
          position={[i.lat, i.lon]}
          icon={issueIcon(i, i.code === selected, dimOthers && !!selected && i.code !== selected)}
          zIndexOffset={i.code === selected ? 1000 : Math.round(i.priority)}
          eventHandlers={{ click: () => onSelect?.(i.code) }}
        >
          {hoverTooltips && (
            <Tooltip direction="top" offset={[0, -14]} className="map-tip" opacity={1}>
              <div className="map-tip-head">
                <span className="mono faint">{i.code}</span>
                <span className="band" data-band={bandOf(i.priority)}>
                  <i />
                  {Math.round(i.priority)}
                </span>
              </div>
              <b>{i.title}</b>
              <div className="faint">
                {i.locality} · {i.report_count} report{i.report_count === 1 ? "" : "s"}
              </div>
            </Tooltip>
          )}
        </Marker>
      ))}
      {children}
    </MapContainer>
  );
}

export function MapZoom() {
  const map = useMap();
  return (
    <div className="map-zoom leaflet-control">
      <button className="btn sm icon" onClick={() => map.zoomIn()} aria-label="Zoom in">
        +
      </button>
      <button className="btn sm icon" onClick={() => map.zoomOut()} aria-label="Zoom out">
        −
      </button>
    </div>
  );
}
