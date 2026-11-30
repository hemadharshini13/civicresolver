import type { Band, Category, Status, Verification } from "./api";

export const CATEGORY: Record<Category, { label: string; short: string; color: string }> = {
  street_condition: { label: "Street Condition", short: "Street", color: "var(--cat-street)" },
  sanitation: { label: "Waste & Sanitation", short: "Sanitation", color: "var(--cat-sanitation)" },
  illegal_parking: { label: "Illegal Parking", short: "Parking", color: "var(--cat-parking)" },
  blocked_road: { label: "Blocked Road", short: "Blocked", color: "var(--cat-blocked)" },
};
export const CATEGORY_KEYS = Object.keys(CATEGORY) as Category[];

export const BAND: Record<Band, { label: string; color: string; min: number }> = {
  critical: { label: "Critical", color: "var(--p-critical)", min: 75 },
  high: { label: "High", color: "var(--p-high)", min: 55 },
  medium: { label: "Medium", color: "var(--p-medium)", min: 35 },
  low: { label: "Low", color: "var(--p-low)", min: 0 },
};
export const BAND_KEYS: Band[] = ["critical", "high", "medium", "low"];

export const STATUS: Record<Status, string> = {
  new: "New",
  triaged: "Triaged",
  assigned: "Assigned",
  in_progress: "In progress",
  resolved: "Resolved",
  rejected: "Rejected",
};

export const VERIFICATION: Record<Verification, { label: string; hint: string }> = {
  verified: { label: "Photo verified", hint: "Detector found the reported issue in the photo" },
  mismatch: { label: "Photo mismatch", hint: "Photo shows a different issue than the description" },
  inconclusive: { label: "Inconclusive", hint: "Photo attached but nothing relevant detected" },
  text_only: { label: "Text only", hint: "No photo attached" },
  unverified: { label: "Unverified", hint: "Not yet checked" },
};

export const CHANNEL: Record<string, string> = {
  web: "Web portal",
  mobile: "Mobile app",
  call_centre: "Call centre",
  operator: "Operator desk",
};

export function bandOf(score: number): Band {
  if (score >= 75) return "critical";
  if (score >= 55) return "high";
  if (score >= 35) return "medium";
  return "low";
}

const parse = (iso: string) => new Date(iso);

export function relTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const s = Math.round((now - parse(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return parse(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function duration(fromIso: string, toIso?: string | null): string {
  const ms = (toIso ? parse(toIso).getTime() : Date.now()) - parse(fromIso).getTime();
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`;
  if (h < 48) return `${Math.round(h)}h`;
  return `${Math.round(h / 24)}d`;
}

export function dateTime(iso: string): string {
  return parse(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}K`;
  return n.toLocaleString();
}

export const pct = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined ? "n/a" : `${(v * 100).toFixed(digits)}%`;

export function minutes(m: number | null): { value: string; unit: string } {
  if (m === null) return { value: "n/a", unit: "" };
  if (m < 90) return { value: m.toFixed(0), unit: "min" };
  return { value: (m / 60).toFixed(1), unit: "h" };
}

export function metres(m: number | null | undefined): string {
  if (m === null || m === undefined) return "";
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
