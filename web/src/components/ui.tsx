import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  CircleDashed,
  CircleDot,
  FileText,
  ImageOff,
  Loader,
  Minus,
  ScanEye,
  ShieldCheck,
  UserCheck,
  XCircle,
} from "lucide-react";
import type { Band, Category, Status, Verification } from "../lib/api";
import { BAND, CATEGORY, STATUS, VERIFICATION, bandOf } from "../lib/format";
import { useCountUp } from "../lib/hooks";

/* -------------------------------------------------------------- card */
export function Card({
  children,
  className = "",
  spot = true,
  lift = false,
  style,
  as: As = "section",
  ...rest
}: {
  children: ReactNode;
  className?: string;
  spot?: boolean;
  lift?: boolean;
  style?: CSSProperties;
  as?: "section" | "div" | "article";
} & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={`card ${spot ? "spot" : ""} ${lift ? "lift" : ""} ${className}`} style={style} {...rest}>
      {children}
    </As>
  );
}

export function CardHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="card-head">
      <div style={{ minWidth: 0 }}>
        <h3 className="card-title">{title}</h3>
        {sub && <div className="card-sub">{sub}</div>}
      </div>
      {children && <div className="row" style={{ marginLeft: "auto" }}>{children}</div>}
    </header>
  );
}

/* -------------------------------------------------------------- numbers */
export function CountUp({ value, decimals = 0, suffix = "" }: { value: number; decimals?: number; suffix?: string }) {
  const v = useCountUp(value);
  return (
    <>
      {v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}
      {suffix}
    </>
  );
}

export function Delta({ cur, prev, upIsGood = true, neutral = false, label = "vs prev." }: { cur: number; prev: number; upIsGood?: boolean; neutral?: boolean; label?: string }) {
  if (!prev) return <span className="delta flat">no prior data</span>;
  const d = (cur - prev) / prev;
  const flat = Math.abs(d) < 0.005;
  const good = flat ? null : d > 0 === upIsGood;
  return (
    <span className={`delta ${flat || neutral ? "flat" : good ? "good" : "bad"}`}>
      {flat ? <Minus /> : d > 0 ? <ArrowUpRight /> : <ArrowDownRight />}
      {(Math.abs(d) * 100).toFixed(1)}%<span className="faint" style={{ fontWeight: 400, marginLeft: 4 }}>{label}</span>
    </span>
  );
}

/* -------------------------------------------------------------- badges */
export function CategoryChip({ category, subtle = false }: { category: Category; subtle?: boolean }) {
  const c = CATEGORY[category];
  return (
    <span className={`chip ${subtle ? "subtle" : ""}`} style={{ ["--c" as string]: c.color }}>
      <i className="dot" />
      {c.label}
    </span>
  );
}

export function BandBadge({ band, score }: { band?: Band; score?: number }) {
  const b = band ?? bandOf(score ?? 0);
  return (
    <span className="band" data-band={b}>
      <i />
      {BAND[b].label}
    </span>
  );
}

const STATUS_ICON: Record<Status, typeof Circle> = {
  new: CircleDashed,
  triaged: CircleDot,
  assigned: UserCheck,
  in_progress: Loader,
  resolved: CheckCircle2,
  rejected: XCircle,
};
export function StatusBadge({ status }: { status: Status }) {
  const Icon = STATUS_ICON[status];
  return (
    <span className="status" data-s={status}>
      <Icon />
      {STATUS[status]}
    </span>
  );
}

const VERIF_ICON: Record<Verification, typeof Circle> = {
  verified: ShieldCheck,
  mismatch: AlertTriangle,
  inconclusive: ScanEye,
  text_only: FileText,
  unverified: ImageOff,
};
export function VerificationBadge({ v, compact = false }: { v: Verification; compact?: boolean }) {
  const Icon = VERIF_ICON[v];
  return (
    <span className="verif" data-v={v} title={VERIFICATION[v].hint}>
      <Icon />
      {compact ? null : VERIFICATION[v].label}
    </span>
  );
}

export function PriorityMeter({ score, showLabel = false }: { score: number; showLabel?: boolean }) {
  const b = bandOf(score);
  return (
    <div className="pmeter" style={{ ["--c" as string]: BAND[b].color }}>
      <span className="pmeter-score">{Math.round(score)}</span>
      <span className="pmeter-track">
        <span className="pmeter-fill" style={{ width: `${score}%` }} />
      </span>
      {showLabel && <BandBadge band={b} />}
    </div>
  );
}

/* -------------------------------------------------------------- segmented */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: ReactNode; count?: number }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLButtonElement>(`button[data-v="${CSS.escape(value)}"]`);
    if (el) setThumb({ x: el.offsetLeft, w: el.offsetWidth });
  }, [value, options.length, options.map((o) => o.count).join()]);
  return (
    <div className="seg" ref={ref} role="group">
      {thumb && <span className="seg-thumb" style={{ transform: `translateX(${thumb.x - 3}px)`, width: thumb.w, left: 3 }} />}
      {options.map((o) => (
        <button key={o.value} data-v={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined && <span className="count tnum">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function Skeleton({ h = 14, w = "100%", style }: { h?: number; w?: number | string; style?: CSSProperties }) {
  return <div className="skel" style={{ height: h, width: w, ...style }} />;
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <div style={{ color: "var(--text-2)", fontWeight: 500 }}>{title}</div>
      {children && <div style={{ fontSize: 12.5 }}>{children}</div>}
    </div>
  );
}

/* -------------------------------------------------------------- toasts */
type Toast = { id: number; title: string; body?: string; kind?: "ok" | "error" };
const ToastCtx = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { ...t, id }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="toast" data-kind={t.kind ?? "ok"}>
            {t.kind === "error" ? <AlertTriangle /> : <CheckCircle2 />}
            <div>
              <div className="toast-title">{t.title}</div>
              {t.body && <div className="toast-body">{t.body}</div>}
            </div>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
