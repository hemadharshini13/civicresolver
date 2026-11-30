import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/* ------------------------------------------------------------------ utils */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

const fmtTick = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}K` : Number.isInteger(v) ? v.toLocaleString() : v.toFixed(2));

/* --------------------------------------------------------------- legend */
export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label} className="legend-item">
          <i style={{ background: i.color }} className={i.dashed ? "dashed" : ""} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------- line chart */
export interface Series {
  key: string;
  label: string;
  color: string;
  values: number[];
  area?: boolean;
}

export function LineChart({
  series,
  labels,
  height = 220,
  yMax,
  yFormat = fmtTick,
  xFormat = (s: string) => s,
  endLabels = true,
}: {
  series: Series[];
  labels: string[];
  height?: number;
  yMax?: number;
  yFormat?: (v: number) => string;
  xFormat?: (s: string) => string;
  endLabels?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 36, r: endLabels ? 44 : 12, t: 10, b: 26 };
  const W = Math.max(0, width);
  const iw = Math.max(1, W - pad.l - pad.r);
  const ih = height - pad.t - pad.b;
  const max = yMax ?? Math.max(1, ...series.flatMap((s) => s.values));
  const ticks = yMax ? [0, yMax * 0.25, yMax * 0.5, yMax * 0.75, yMax] : niceTicks(max);
  const top = ticks[ticks.length - 1];
  const n = labels.length;
  const x = (i: number) => pad.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => pad.t + ih - (v / top) * ih;

  const paths = useMemo(
    () =>
      series.map((s) => {
        const d = s.values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
        const area = `${d}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
        return { ...s, d, area };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, W, height, top]
  );

  // end labels with simple collision avoidance (drop the later one)
  const ends = useMemo(() => {
    const placed: { y: number; s: Series }[] = [];
    [...series]
      .sort((a, b) => b.values[b.values.length - 1] - a.values[a.values.length - 1])
      .forEach((s) => {
        const yy = y(s.values[s.values.length - 1] ?? 0);
        if (placed.every((p) => Math.abs(p.y - yy) > 13)) placed.push({ y: yy, s });
      });
    return placed;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, W, height, top]);

  const xTickEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 80))));

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left - pad.l;
    const i = Math.round((px / iw) * (n - 1));
    setHover(i < 0 || i >= n ? null : i);
  };

  return (
    <div ref={ref} className="chart" style={{ height }}>
      {W > 0 && (
        <svg width={W} height={height} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? "axis" : "grid"} />
              <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">
                {yFormat(t)}
              </text>
            </g>
          ))}
          {labels.map((l, i) =>
            (i % xTickEvery === 0 && (i === n - 1 || x(n - 1) - x(i) > 56)) || i === n - 1 ? (
              <text key={l + i} x={x(i)} y={height - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} className="tick">
                {xFormat(l)}
              </text>
            ) : null
          )}
          {paths.map((p) =>
            p.area ? <path key={p.key + "a"} d={p.area} fill={p.color} opacity={0.1} /> : null
          )}
          {paths.map((p) => (
            <path key={p.key} d={p.d} fill="none" stroke={p.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="line-path" />
          ))}
          {endLabels &&
            ends.map(({ s, y: yy }) => (
              <g key={s.key + "e"}>
                <circle cx={x(n - 1)} cy={y(s.values[n - 1] ?? 0)} r={4} fill={s.color} stroke="var(--surface-1)" strokeWidth={2} />
                <text x={x(n - 1) + 9} y={yy} dy="0.32em" className="end-label">
                  {yFormat(s.values[n - 1] ?? 0)}
                </text>
              </g>
            ))}
          {hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} className="crosshair" />
              {series.map((s) => (
                <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={4.5} fill={s.color} stroke="var(--surface-1)" strokeWidth={2} />
              ))}
            </g>
          )}
        </svg>
      )}
      {hover !== null && W > 0 && (
        <div
          className="tip"
          style={{
            left: 0,
            top: 0,
            transform: `translate(${Math.min(x(hover) + 14, W - 180)}px, ${pad.t}px)`,
          }}
        >
          <div className="tip-title">{xFormat(labels[hover])}</div>
          {series.map((s) => (
            <div key={s.key} className="tip-row">
              <span className="key" style={{ ["--c" as string]: s.color }} />
              {s.label}
              <b>{yFormat(s.values[hover] ?? 0)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- sparkline */
export function Sparkline({ values, color = "var(--text-3)", accent = "var(--accent)", height = 34 }: { values: number[]; color?: string; accent?: string; height?: number }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...values);
  const n = values.length;
  const x = (i: number) => 2 + (i / Math.max(1, n - 1)) * (W - 4);
  const y = (v: number) => height - 3 - (v / max) * (height - 8);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return (
    <div ref={ref} className="chart" style={{ height }}>
      {W > 0 && (
        <svg
          width={W}
          height={height}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / W) * (n - 1)))));
          }}
          onPointerLeave={() => setHover(null)}
        >
          <path d={`${d}L${x(n - 1)},${height}L${x(0)},${height}Z`} fill={accent} opacity={0.08} />
          <path d={d} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
          <circle cx={x(n - 1)} cy={y(values[n - 1] ?? 0)} r={3} fill={accent} />
          {hover !== null && <circle cx={x(hover)} cy={y(values[hover])} r={3.5} fill={accent} stroke="var(--surface-1)" strokeWidth={2} />}
        </svg>
      )}
      {hover !== null && (
        <div className="tip mini" style={{ transform: `translate(${Math.min(x(hover) - 20, W - 60)}px, -30px)` }}>
          <b>{values[hover]}</b>
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- bar list */
export function BarList({
  rows,
  format = (v: number) => v.toLocaleString(),
  max,
}: {
  rows: { key: string; label: ReactNode; value: number; color?: string; sub?: ReactNode }[];
  format?: (v: number) => string;
  max?: number;
}) {
  const m = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="barlist">
      {rows.map((r, i) => (
        <div key={r.key} className="barlist-row" style={{ animationDelay: `${i * 40}ms` }}>
          <div className="barlist-label">{r.label}</div>
          <div className="barlist-track">
            <div className="barlist-fill" style={{ width: `${(r.value / m) * 100}%`, background: r.color ?? "var(--cat-street)" }} />
          </div>
          <div className="barlist-value tnum">{format(r.value)}</div>
          {r.sub && <div className="barlist-sub">{r.sub}</div>}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ heatmap */
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export function Heatmap({ data }: { data: number[][] }) {
  const [tip, setTip] = useState<{ d: number; h: number; x: number; y: number } | null>(null);
  const max = Math.max(1, ...data.flat());
  const steps = ["var(--seq-0)", "var(--seq-1)", "var(--seq-2)", "var(--seq-3)", "var(--seq-4)", "var(--seq-5)"];
  const color = (v: number) => (v === 0 ? "var(--surface-3)" : steps[Math.min(steps.length - 1, 1 + Math.floor((v / max) * (steps.length - 1.01)))]);
  return (
    <div className="heatmap" onPointerLeave={() => setTip(null)}>
      <div className="heatmap-grid">
        {data.map((row, d) => (
          <div key={d} className="heatmap-row">
            <span className="heatmap-day">{DAYS[d]}</span>
            {row.map((v, h) => (
              <span
                key={h}
                className="heatmap-cell"
                style={{ background: color(v) }}
                onPointerEnter={(e) => {
                  const r = (e.currentTarget.parentElement!.parentElement as HTMLElement).getBoundingClientRect();
                  const c = e.currentTarget.getBoundingClientRect();
                  setTip({ d, h, x: c.left - r.left, y: c.top - r.top });
                }}
              />
            ))}
          </div>
        ))}
        <div className="heatmap-row axis">
          <span className="heatmap-day" />
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h} className="heatmap-hour">
              {h % 6 === 0 ? `${String(h).padStart(2, "0")}` : ""}
            </span>
          ))}
        </div>
      </div>
      <div className="heatmap-scale">
        <span>Fewer</span>
        {steps.slice(1).map((s) => (
          <i key={s} style={{ background: s }} />
        ))}
        <span>More reports</span>
      </div>
      {tip && (
        <div className="tip" style={{ left: 0, top: 0, transform: `translate(${Math.min(tip.x - 40, 260)}px, ${tip.y - 52}px)` }}>
          <div className="tip-title">
            {DAYS[tip.d]} {String(tip.h).padStart(2, "0")}:00 to {String(tip.h + 1).padStart(2, "0")}:00
          </div>
          <div className="tip-row">
            Reports<b>{data[tip.d][tip.h]}</b>
          </div>
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------- confusion-style matrix */
export function Matrix({ rows, cols, data, rowTitle, colTitle }: { rows: string[]; cols: string[]; data: number[][]; rowTitle: string; colTitle: string }) {
  const [hl, setHl] = useState<[number, number] | null>(null);
  const rowSums = data.map((r) => r.reduce((a, b) => a + b, 0) || 1);
  const steps = ["var(--seq-1)", "var(--seq-2)", "var(--seq-3)", "var(--seq-4)", "var(--seq-5)"];
  return (
    <div className="matrix" onPointerLeave={() => setHl(null)}>
      <div className="matrix-coltitle">{colTitle}</div>
      <div className="matrix-body" style={{ gridTemplateColumns: `minmax(110px, auto) repeat(${cols.length}, minmax(52px, 1fr))` }}>
        <div className="matrix-rowtitle">{rowTitle}</div>
        {cols.map((c, j) => (
          <div key={c} className={`matrix-colhead ${hl && hl[1] === j ? "hl" : ""}`}>
            {c}
          </div>
        ))}
        {data.map((r, i) => (
          <div key={i} style={{ display: "contents" }}>
            <div className={`matrix-rowhead ${hl && hl[0] === i ? "hl" : ""}`}>{rows[i]}</div>
            {r.map((v, j) => {
              const share = v / rowSums[i];
              const bg = v === 0 ? "var(--surface-3)" : steps[Math.min(4, Math.floor(share * 4.999))];
              const dark = share > 0.5;
              return (
                <div
                  key={j}
                  className={`matrix-cell ${i === j ? "diag" : ""} ${hl && (hl[0] === i || hl[1] === j) ? "cross" : ""}`}
                  style={{ background: bg, color: v === 0 ? "var(--text-3)" : dark ? "var(--seq-hi-ink)" : "var(--text-1)" }}
                  onPointerEnter={() => setHl([i, j])}
                  title={`${rows[i]} → ${cols[j]}: ${v} (${(share * 100).toFixed(1)}% of row)`}
                >
                  <b className="tnum">{v}</b>
                  <small>{(share * 100).toFixed(0)}%</small>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ----------------------------------------------------- tall segmented bar */
export function SegmentedBar({ parts, height = 28, showLegend = true }: { parts: { key: string; label: string; value: number; color: string; ink?: string }[]; height?: number; showLegend?: boolean }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div className="segbar-wrap">
      <div className="segbar" style={{ height }} role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join(", ")}>
        {parts
          .filter((p) => p.value > 0)
          .map((p) => {
            const share = p.value / total;
            return (
              <div
                key={p.key}
                className={`segbar-part ${hover && hover !== p.key ? "dim" : ""}`}
                style={{ flexGrow: p.value, background: p.color, color: p.ink ?? "#fff" }}
                onPointerEnter={() => setHover(p.key)}
                onPointerLeave={() => setHover(null)}
                title={`${p.label}: ${p.value} (${(share * 100).toFixed(0)}%)`}
              >
                {share > 0.09 && height >= 20 ? <span>{p.value}</span> : null}
              </div>
            );
          })}
      </div>
      {showLegend && (
        <div className="legend">
          {parts.map((p) => (
            <span key={p.key} className={`legend-item ${hover === p.key ? "on" : ""}`} onPointerEnter={() => setHover(p.key)} onPointerLeave={() => setHover(null)}>
              <i style={{ background: p.color }} />
              {p.label}
              {(p.value / total) * 100 <= 9 && <b className="tnum">{p.value}</b>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------- prob bars */
export function ProbBars({ rows }: { rows: { key: string; label: string; value: number; color: string; top?: boolean }[] }) {
  return (
    <div className="probbars">
      {rows.map((r, i) => (
        <div key={r.key} className={`probbar ${r.top ? "top" : ""}`}>
          <span className="probbar-label">
            <i style={{ background: r.color }} />
            {r.label}
          </span>
          <span className="probbar-track">
            <span className="probbar-fill" style={{ width: `${Math.max(0.5, r.value * 100)}%`, background: r.color, animationDelay: `${i * 60}ms` }} />
          </span>
          <span className="probbar-value tnum">{(r.value * 100).toFixed(1)}%</span>
        </div>
      ))}
    </div>
  );
}
