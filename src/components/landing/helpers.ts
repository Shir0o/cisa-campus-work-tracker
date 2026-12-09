// Shared helpers for the role-based landing pages and My Day. Extracted from
// MyDay.tsx so the new Trainee/Student/Community landings reuse the same
// formatting and styling primitives instead of duplicating them.
import { Stage } from "../../types";

export const DAY_MS = 86_400_000;

export const parseMs = (s?: any): number | null => {
  if (!s) return null;
  if (typeof s?.toMillis === 'function') return s.toMillis();
  if (typeof s?.toDate === 'function') return s.toDate().getTime();
  if (typeof s?.seconds === 'number') return s.seconds * 1000;
  if (typeof s === 'number') return Number.isNaN(s) ? null : s;
  const t = new Date(s).getTime();
  return Number.isNaN(t) ? null : t;
};

export const daysSince = (ms: number) => Math.max(0, Math.floor((Date.now() - ms) / DAY_MS));

export const connectedLabel = (d: number) =>
  d === 0
    ? "Connected today"
    : d === 1
      ? "Last connected yesterday"
      : `Last connected ${d} days ago`;

export const truncate = (s: string | undefined, n: number) =>
  s && s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "…" : s || "";

export const agoLabel = (iso?: string | null, t?: (key: string, fallback?: string) => string) => {
  const ms = parseMs(iso);
  const d = ms == null ? 0 : daysSince(ms);
  if (t) {
    return d === 1
      ? t("prayers.day_ago", "1 day ago").replace("{n}", "1")
      : t("prayers.days_ago", `${d} days ago`).replace("{n}", String(d));
  }
  return `${d} ${d === 1 ? "day" : "days"} ago`;
};

export const getGreeting = () => {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
};

/** The greeting key for a given hour — the phone and desktop must never wish
 *  someone good morning at 1pm, so the hour decides the key and the copy comes
 *  from the dictionary. */
export const greetingKey = (now: Date = new Date()) => {
  const hour = now.getHours();
  if (hour < 12) return "myDay.good_morning";
  if (hour < 18) return "myDay.good_afternoon";
  return "myDay.good_evening";
};

// Shared input/label classes for the inline editors and composers.
export const editInputClass =
  "w-full px-3 py-2 rounded-sm border border-outline-variant bg-surface text-sm text-on-surface focus:border-primary focus:outline-none";
export const dueLabelClass =
  "text-xs font-medium text-on-surface-variant";

// Card shell shared by the landing/My Day sections. Bento containers are 24px.
export const cardClass = "bg-surface rounded-xl border border-outline-variant/60 px-5";

// Resolve a stage's color classes from the stage list (fallback neutral).
export const stageColor = (stages: Stage[], label?: string) =>
  stages.find((s) => s.label === label)?.color || "bg-surface-variant text-on-surface-variant";
