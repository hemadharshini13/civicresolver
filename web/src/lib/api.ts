export type Category = "street_condition" | "sanitation" | "illegal_parking" | "blocked_road";
export type Band = "critical" | "high" | "medium" | "low";
export type Status = "new" | "triaged" | "assigned" | "in_progress" | "resolved" | "rejected";
export type Verification = "verified" | "mismatch" | "inconclusive" | "text_only" | "unverified";

export interface Poi {
  name: string;
  kind: string;
  lat: number;
  lon: number;
  distance_m?: number;
}

export interface Factor {
  value: number;
  weight: number;
  points: number;
  label: string;
}

export interface Detection {
  label: string;
  source: "civic" | "context";
  conf: number;
  box: [number, number, number, number];
  category: Category | null;
}

export interface Report {
  code: string;
  channel: string;
  text: string;
  image_url: string | null;
  lat: number;
  lon: number;
  created_at: string;
  text_category: Category;
  text_confidence: number;
  text_probs: Record<Category, number>;
  vision_category: Category | null;
  vision_confidence: number | null;
  detections: Detection[];
  fused_category: Category;
  fused_confidence: number;
  verification: Verification;
  urgency: number;
  urgency_terms: string[];
  merged: boolean;
  distance_to_issue_m: number | null;
  timings_ms: { text: number; vision: number; total: number };
  issue_code: string | null;
}

export interface IssueEvent {
  kind: string;
  message: string;
  actor: string;
  data: Record<string, unknown>;
  created_at: string;
}

export interface Issue {
  code: string;
  category: Category;
  status: Status;
  title: string;
  lat: number;
  lon: number;
  locality: string;
  zone: string;
  ward: number;
  department: string;
  assignee: string | null;
  report_count: number;
  priority: number;
  band: Band;
  verification: Verification;
  nearest_poi: Poi | null;
  cover_image: string | null;
  first_reported_at: string;
  last_reported_at: string;
  triaged_at: string | null;
  resolved_at: string | null;
  updated_at: string;
  priority_factors?: Record<string, Factor>;
  reports?: Report[];
  events?: IssueEvent[];
}

export interface Overview {
  generated_at: string;
  window_days: number;
  kpis: {
    open_issues: number;
    critical_open: number;
    reports: number;
    reports_prev: number;
    merged: number;
    merged_prev: number;
    dedup_rate: number;
    verification_rate: number | null;
    photo_rate: number;
    median_dispatch_min: number | null;
    auto_dispatch_rate: number | null;
    median_resolution_h: number | null;
    resolved: number;
    sla_breaches: number;
  };
  series: { date: string; reports: number; merged: number; issues: number; resolved: number; photos: number; verified: number }[];
  by_category: { category: Category; label: string; open: number; reports: number; avg_priority: number }[];
  by_zone: { zone: string; open: number; critical: number; avg_priority: number }[];
  bands: Record<Band, number>;
  status: Record<string, number>;
  heatmap: number[][];
  activity: {
    kind: string;
    message: string;
    actor: string;
    created_at: string;
    issue_code: string;
    issue_title: string;
    category: Category;
  }[];
}

export interface Meta {
  city: { name: string; center: [number, number] };
  categories: { key: Category; label: string; department: string }[];
  crews: Record<Category, string[]>;
  pois: Poi[];
  localities: { name: string; lat: number; lon: number; zone: string }[];
  database: string;
}

export interface OpsSettings {
  cluster_radius_m: number;
  cluster_window_days: number;
  fusion_text_weight: number;
  vision_min_conf: number;
  verify_threshold: number;
  auto_assign: boolean;
  priority_weights: Record<string, number>;
  rescored?: number;
}

export interface Analysis {
  text: { category: Category; confidence: number; probs: Record<Category, number>; ms: number };
  vision: {
    detections: Detection[];
    evidence: Partial<Record<Category, number>>;
    category: Category | null;
    confidence: number | null;
    ms: number;
  } | null;
  fusion: {
    category: Category;
    confidence: number;
    verification: Verification;
    agreement: number | null;
    scores: Record<Category, number>;
    needs_review: boolean;
  };
  urgency: { score: number; terms: string[] };
  timings_ms: { text: number; vision: number; total: number };
}

export interface IngestResult {
  analysis: Analysis;
  report?: Report;
  issue?: Issue;
  created?: boolean;
  distance_m?: number | null;
  priority?: { score: number; band: Band; factors: Record<string, Factor> };
  match?: { issue_code: string | null; distance_m: number | null };
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/* Free-tier hosts sleep when idle and take 30 to 60 s to wake. Reads retry with backoff
   while the backend boots; writes are never retried (they may already have been applied). */
const WAKE_STATUSES = new Set([502, 503, 504]);
const WAKE_BUDGET_MS = 120_000;
let waking = false;
function setWaking(v: boolean) {
  if (v !== waking) {
    waking = v;
    window.dispatchEvent(new CustomEvent("cr-api-waking", { detail: v }));
  }
}
export const isWaking = () => waking;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const retryable = !init?.method || init.method === "GET";
  const started = Date.now();
  let delay = 1500;
  for (;;) {
    let res: Response | null = null;
    try {
      res = await fetch(path, init);
    } catch {
      res = null; // network error: backend asleep or unreachable
    }
    const asleep = res === null || WAKE_STATUSES.has(res.status);
    if (asleep && retryable && Date.now() - started < WAKE_BUDGET_MS) {
      setWaking(true);
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 1.5, 6000);
      continue;
    }
    if (res === null) {
      throw new ApiError(0, "Cannot reach the API server");
    }
    if (!asleep) setWaking(false);
    if (!res.ok) {
      let msg = res.statusText;
      try {
        const body = await res.json();
        msg = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail ?? body);
      } catch {
        /* not json */
      }
      throw new ApiError(res.status, msg);
    }
    return res.json() as Promise<T>;
  }
}

const qs = (p: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  Object.entries(p).forEach(([k, v]) => v !== undefined && v !== null && v !== "" && s.set(k, String(v)));
  const str = s.toString();
  return str ? `?${str}` : "";
};

export const api = {
  health: () =>
    request<{ status: string; version: string; database: string; models: Record<string, boolean>; device: string; runtime?: string }>(
      "/api/health"
    ),
  meta: () => request<Meta>("/api/meta"),
  overview: (days = 30) => request<Overview>(`/api/stats/overview${qs({ days })}`),
  issues: (p: Record<string, string | number | undefined> = {}) =>
    request<{ total: number; items: Issue[] }>(`/api/issues${qs(p)}`),
  issue: (code: string) => request<Issue>(`/api/issues/${code}`),
  updateIssue: (code: string, body: Partial<{ status: Status; assignee: string; note: string }>) =>
    request<Issue>(`/api/issues/${code}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  submitReport: (form: FormData) => request<IngestResult>("/api/reports", { method: "POST", body: form }),
  reports: (p: Record<string, string | number | undefined> = {}) => request<Report[]>(`/api/reports${qs(p)}`),
  models: () => request<any>("/api/models"),
  settings: () => request<OpsSettings>("/api/settings"),
  saveSettings: (body: Partial<OpsSettings>) =>
    request<OpsSettings>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  resetSettings: () => request<OpsSettings>("/api/settings/reset", { method: "POST" }),
};
