import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  BrainCircuit,
  ChevronRight,
  CornerDownLeft,
  FilePlus2,
  LayoutDashboard,
  ListChecks,
  Map as MapIcon,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { api, isWaking, type Issue } from "../lib/api";
import { CATEGORY } from "../lib/format";
import { useAsync, useHotkey, useInterval } from "../lib/hooks";
import { useTheme } from "../lib/theme";
import { BandBadge } from "./ui";

export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size }}>
      <svg width={size - 8} height={size - 8} viewBox="0 0 24 24" fill="none">
        <circle className="ring ring-outer" cx="12" cy="12" r="10" stroke="var(--accent)" strokeOpacity=".35" strokeWidth="1.5" />
        <circle className="ring" cx="12" cy="12" r="5.6" stroke="var(--accent)" strokeOpacity=".75" strokeWidth="1.5" />
        <circle cx="12" cy="12" r="2.2" fill="var(--accent)" />
      </svg>
    </span>
  );
}

const NAV = [
  {
    group: "Operations",
    items: [
      { to: "/", label: "Overview", icon: LayoutDashboard, kbd: "G O" },
      { to: "/map", label: "Live map", icon: MapIcon, kbd: "G M" },
      { to: "/issues", label: "Issue queue", icon: ListChecks, kbd: "G I", badge: true },
      { to: "/intake", label: "New report", icon: FilePlus2, kbd: "N" },
    ],
  },
  {
    group: "Intelligence",
    items: [{ to: "/models", label: "Model performance", icon: BrainCircuit, kbd: "G P" }],
  },
  {
    group: "Administration",
    items: [{ to: "/settings", label: "Configuration", icon: SlidersHorizontal, kbd: "G S" }],
  },
];

function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const loc = useLocation();
  const ref = useRef<HTMLElement>(null);
  const [ind, setInd] = useState<{ y: number; h: number } | null>(null);
  const health = useAsync(() => api.health(), []);
  const crit = useAsync(() => api.issues({ status: "open", band: "critical", limit: 1 }), [loc.pathname]);
  useInterval(() => health.reload(), 30000);

  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(".nav-item.active");
    if (el && ref.current) {
      const r = ref.current.getBoundingClientRect();
      const e = el.getBoundingClientRect();
      setInd({ y: e.top - r.top, h: e.height });
    } else setInd(null);
  }, [loc.pathname, collapsed]);

  const h = health.data;
  const state = health.error ? "down" : h?.status === "ok" ? "ok" : "degraded";

  return (
    <aside className="sidebar" ref={ref}>
      <div className="brand">
        <LogoMark />
        <div className="brand-text" style={{ transition: "opacity var(--t-med)" }}>
          <div className="brand-name">CivicResolver</div>
          <div className="brand-sub">Coimbatore Corporation</div>
        </div>
      </div>
      {ind && (
        <span
          className="nav-indicator"
          style={{ transform: `translateY(${ind.y}px)`, height: ind.h, top: 0, left: 10, right: 10 }}
        />
      )}
      {NAV.map((g) => (
        <nav key={g.group} className="nav-group" aria-label={g.group}>
          <div className="nav-label eyebrow">{g.group}</div>
          {g.items.map((it) => (
            <NavLink key={it.to} to={it.to} end={it.to === "/"} className="nav-item" title={collapsed ? it.label : undefined}>
              <it.icon />
              <span className="nav-text">{it.label}</span>
              {it.badge && crit.data && crit.data.total > 0 ? (
                <span className="nav-badge" title="Open critical issues">{crit.data.total}</span>
              ) : (
                <span className="nav-kbd">{it.kbd}</span>
              )}
            </NavLink>
          ))}
        </nav>
      ))}
      <div className="sidebar-foot">
        <div className="sys-card" title={health.error ? "API unreachable" : `API ${h?.version ?? ""}`}>
          <span className="sys-dot" data-state={state} />
          <div className="sys-text">
            <span style={{ fontWeight: 500 }}>
              {state === "ok" ? "All systems normal" : state === "down" ? "API unreachable" : "Degraded"}
            </span>
            <span className="faint">
              {h ? `${h.database === "postgis" ? "PostGIS" : "SQLite"} · ${h.device === "cuda" ? "GPU inference" : h.runtime === "onnx" ? "ONNX CPU inference" : "CPU inference"}` : "Checking"}
            </span>
          </div>
        </div>
        <div className="user-row">
          <span className="avatar">RK</span>
          <div className="sys-text">
            <span style={{ fontWeight: 500 }}>R. Kavitha</span>
            <span className="faint">Duty officer · Central zone</span>
          </div>
          <button className="btn ghost sm icon" style={{ marginLeft: "auto" }} onClick={onToggle} aria-label="Toggle sidebar">
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
        </div>
      </div>
    </aside>
  );
}

const TITLES: Record<string, string> = {
  "": "Overview",
  map: "Live map",
  issues: "Issue queue",
  intake: "New report",
  models: "Model performance",
  settings: "Configuration",
};

function Topbar({ onSearch }: { onSearch: () => void }) {
  const loc = useLocation();
  const { theme, toggle } = useTheme();
  const nav = useNavigate();
  const parts = loc.pathname.split("/").filter(Boolean);
  return (
    <header className="topbar">
      <div className="crumbs">
        <span>Operations</span>
        <ChevronRight />
        {parts.length > 1 ? (
          <>
            <NavLink to={`/${parts[0]}`} style={{ color: "var(--text-2)" }}>
              {TITLES[parts[0]]}
            </NavLink>
            <ChevronRight />
            <b className="mono">{parts[1]}</b>
          </>
        ) : (
          <b>{TITLES[parts[0] ?? ""] ?? ""}</b>
        )}
      </div>
      <button className="search-trigger" onClick={onSearch}>
        <Search />
        <span>Search issues, localities, pages</span>
        <kbd className="kbd">Ctrl K</kbd>
      </button>
      <button className="btn ghost icon" onClick={(e) => toggle(e)} aria-label="Toggle theme" title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
        {theme === "dark" ? <Sun /> : <Moon />}
      </button>
      <button className="btn primary" onClick={() => nav("/intake")}>
        <FilePlus2 />
        New report
      </button>
    </header>
  );
}

/* ------------------------------------------------------------- palette */
function CommandPalette({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [issues, setIssues] = useState<Issue[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    const t = setTimeout(() => {
      api.issues({ q: q || undefined, status: q ? undefined : "open", limit: 7 }).then((r) => setIssues(r.items)).catch(() => {});
    }, 120);
    return () => clearTimeout(t);
  }, [q]);

  const pages = NAV.flatMap((g) => g.items).filter((p) => p.label.toLowerCase().includes(q.toLowerCase()));
  const items: { key: string; icon: ReactNode; label: ReactNode; hint?: ReactNode; go: () => void; group: string }[] = useMemo(
    () => [
      ...pages.map((p) => ({ key: p.to, group: "Pages", icon: <p.icon />, label: p.label, hint: <span className="kbd">{p.kbd}</span>, go: () => nav(p.to) })),
      ...issues.map((i) => ({
        key: i.code,
        group: q ? "Issues" : "Top open issues",
        icon: <span className="dot" style={{ width: 8, height: 8, borderRadius: 2, background: CATEGORY[i.category].color, margin: "0 4px" }} />,
        label: (
          <span>
            {i.title} <span className="faint">· {i.locality}</span>
          </span>
        ),
        hint: (
          <span className="row" style={{ gap: 10 }}>
            <BandBadge score={i.priority} />
            <span className="mono faint">{i.code}</span>
          </span>
        ),
        go: () => nav(`/issues/${i.code}`),
      })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, issues]
  );

  useEffect(() => setActive(0), [q]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && items[active]) {
      items[active].go();
      onClose();
    } else if (e.key === "Escape") onClose();
  };

  let lastGroup = "";
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="palette" role="dialog" aria-label="Command palette" onKeyDown={onKey}>
        <div className="palette-input">
          <Search />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by issue code, title or locality" />
          <span className="kbd">Esc</span>
        </div>
        <div className="palette-list">
          {items.length === 0 && <div className="empty">No matches for "{q}"</div>}
          {items.map((it, idx) => {
            const head = it.group !== lastGroup ? ((lastGroup = it.group), <div key={it.group} className="palette-group eyebrow">{it.group}</div>) : null;
            return (
              <div key={it.key}>
                {head}
                <button
                  className="palette-item"
                  data-active={idx === active}
                  onMouseEnter={() => setActive(idx)}
                  onClick={() => {
                    it.go();
                    onClose();
                  }}
                >
                  {it.icon}
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.label}</span>
                  {it.hint}
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-foot">
          <span className="row" style={{ gap: 6 }}>
            <span className="kbd">Up</span>
            <span className="kbd">Down</span> navigate
          </span>
          <span className="row" style={{ gap: 6 }}>
            <span className="kbd">
              <CornerDownLeft size={11} />
            </span>
            open
          </span>
        </div>
      </div>
    </>
  );
}

function WakeBanner() {
  const [on, setOn] = useState(isWaking());
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const h = (e: Event) => setOn((e as CustomEvent<boolean>).detail);
    window.addEventListener("cr-api-waking", h);
    return () => window.removeEventListener("cr-api-waking", h);
  }, []);
  useEffect(() => {
    if (!on) return setSecs(0);
    const id = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [on]);
  if (!on) return null;
  return (
    <div className="wake-banner" role="status">
      <span className="spinner" />
      <span>
        <b>Starting the analysis server.</b> The free hosting tier sleeps when idle; the first request takes up to a minute.
      </span>
      <span className="faint tnum">{secs}s</span>
    </div>
  );
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("cr-sidebar") === "1");
  const [palette, setPalette] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();
  const contentRef = useRef<HTMLDivElement>(null);
  const gPressed = useRef(0);

  useHotkey("k", (e) => {
    e.preventDefault();
    setPalette((p) => !p);
  }, true);
  useHotkey("n", () => nav("/intake"));
  useHotkey("g", () => (gPressed.current = Date.now()));
  const go = (path: string) => () => Date.now() - gPressed.current < 900 && nav(path);
  useHotkey("o", go("/"));
  useHotkey("m", go("/map"));
  useHotkey("i", go("/issues"));
  useHotkey("p", go("/models"));
  useHotkey("s", go("/settings"));

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [loc.pathname]);

  const toggle = () => {
    setCollapsed((c) => {
      localStorage.setItem("cr-sidebar", c ? "0" : "1");
      return !c;
    });
  };

  return (
    <div className="shell" data-collapsed={collapsed}>
      <Sidebar collapsed={collapsed} onToggle={toggle} />
      <div className="main">
        <Topbar onSearch={() => setPalette(true)} />
        <WakeBanner />
        <div className="content" ref={contentRef} data-route={loc.pathname.split("/")[1] || "home"}>
          <Outlet />
        </div>
      </div>
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
    </div>
  );
}
