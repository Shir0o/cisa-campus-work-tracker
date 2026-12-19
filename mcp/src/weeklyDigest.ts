/**
 * Lightweight, dependency-free weekly digest formatter for the MCP server.
 * Mirrors `src/lib/weeklyDigest.ts` so `mcp/` stays self-contained for Worker builds.
 */

export interface McpDigestInput {
  semester: 'Fall' | 'Spring';
  year: number;
  weekNumber: number;
  issueDate: string;
  windowStart: string;
  windowEnd: string;
  upcomingEnd: string;
  gatherings: Array<{
    id: string;
    name: string;
    date: string;
    order?: number;
    rhythmId?: string;
    location?: string;
    cancelled?: boolean;
    attendance?: { present?: string[]; absent?: string[] };
  }>;
  rhythms: Array<{ id: string; name: string; location?: string }>;
  prayers: Array<{
    id: string;
    contactId: string;
    burden: string;
    status: string;
    teamPrayer?: boolean;
  }>;
  contacts: Array<{
    id: string;
    name: string;
    prayerListRemoved?: unknown;
  }>;
}

const EN_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ES_MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ES_WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function compactDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  const mo = dt.getUTCMonth();
  const day = dt.getUTCDate();
  const wd = dt.getUTCDay();
  return {
    en: `${EN_MONTHS_SHORT[mo]} ${day} (${EN_WEEKDAYS[wd]})`,
    es: `${day} ${ES_MONTHS_SHORT[mo]} (${ES_WEEKDAYS[wd]})`,
  };
}

export function buildMcpWeeklyDigest(input: McpDigestInput) {
  const rhythmMap = new Map(input.rhythms.map((r) => [r.id, r]));

  const active = input.gatherings
    .filter((g) => g.cancelled !== true)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || (a.order ?? 0) - (b.order ?? 0));

  const updates = active
    .filter((g) => g.date >= input.windowStart && g.date <= input.windowEnd)
    .map((g) => {
      const r = g.rhythmId ? rhythmMap.get(g.rhythmId) : undefined;
      const name = r?.name || g.name;
      const loc = g.location || r?.location;
      const count = g.attendance?.present?.length ?? 0;
      return {
        dateLabel: compactDate(g.date),
        attendanceCount: count,
        text: {
          en: `${name}${loc ? ` at ${loc}` : ''}${count > 0 ? ` (${count} attended)` : ''}.`,
          es: `${name}${loc ? ` en ${loc}` : ''}${count > 0 ? ` (${count} asistieron)` : ''}.`,
        },
      };
    });

  const upcomingEvents = active
    .filter((g) => g.date > input.windowEnd && g.date <= input.upcomingEnd)
    .map((g) => {
      const r = g.rhythmId ? rhythmMap.get(g.rhythmId) : undefined;
      const name = r?.name || g.name;
      const loc = g.location || r?.location;
      return {
        dateLabel: compactDate(g.date),
        text: {
          en: loc ? `${name} (${loc})` : name,
          es: loc ? `${name} (${loc})` : name,
        },
      };
    });

  // Shareable digests omit raw prayer burden text entirely.
  const prayerBurdens: Array<{ id: string; text: { en: string; es: string } }> = [];

  return {
    meta: {
      semester: {
        en: `${input.semester} ${input.year}`,
        es: `${input.semester === 'Fall' ? 'Otoño' : 'Primavera'} ${input.year}`,
      },
      weekNumber: input.weekNumber,
      issueDate: input.issueDate,
    },
    updates,
    upcomingEvents,
    prayerBurdens,
  };
}
