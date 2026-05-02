import { useEffect, useMemo, useState } from "react";
import {
  getSupabaseClient,
  isSupabaseConfigured,
  type ApplicationDomain,
  type ApplicationRow,
  type ApplicationStatus,
} from "./lib/supabase";

const STATUSES: ApplicationStatus[] = [
  "Draft",
  "Applied",
  "Interview/Negotiation",
  "Rejected",
];

const STATUS_META: Record<
  ApplicationStatus,
  { label: string; accent: string; dot: string; ring: string }
> = {
  Draft: {
    label: "Draft",
    accent: "from-slate-500/10 to-slate-500/5",
    dot: "bg-slate-400",
    ring: "ring-slate-200",
  },
  Applied: {
    label: "Applied",
    accent: "from-blue-500/10 to-blue-500/5",
    dot: "bg-blue-500",
    ring: "ring-blue-200",
  },
  "Interview/Negotiation": {
    label: "Interview / Negotiation",
    accent: "from-violet-500/10 to-violet-500/5",
    dot: "bg-violet-500",
    ring: "ring-violet-200",
  },
  Rejected: {
    label: "Rejected",
    accent: "from-rose-500/10 to-rose-500/5",
    dot: "bg-rose-500",
    ring: "ring-rose-200",
  },
};

const DOMAIN_META: Record<
  ApplicationDomain,
  { label: string; bg: string; text: string; emoji: string }
> = {
  Job: {
    label: "Job",
    bg: "bg-indigo-50",
    text: "text-indigo-700",
    emoji: "💼",
  },
  Rental: {
    label: "Rental",
    bg: "bg-emerald-50",
    text: "text-emerald-700",
    emoji: "🏠",
  },
  Startup: {
    label: "Startup",
    bg: "bg-amber-50",
    text: "text-amber-700",
    emoji: "🚀",
  },
  Freelance: {
    label: "Freelance",
    bg: "bg-fuchsia-50",
    text: "text-fuchsia-700",
    emoji: "🛠️",
  },
};

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; rows: ApplicationRow[] }
  | { kind: "error"; message: string }
  | { kind: "unconfigured" };

export default function Dashboard() {
  const [state, setState] = useState<LoadState>(
    isSupabaseConfigured ? { kind: "loading" } : { kind: "unconfigured" },
  );
  const [refreshing, setRefreshing] = useState(false);
  const [domainFilter, setDomainFilter] = useState<"all" | ApplicationDomain>(
    "all",
  );
  const [query, setQuery] = useState("");

  async function load() {
    const client = getSupabaseClient();
    if (!client) {
      setState({ kind: "unconfigured" });
      return;
    }
    setRefreshing(true);
    const { data, error } = await client
      .from("applications")
      .select("*")
      .order("date_applied", { ascending: false, nullsFirst: false });
    setRefreshing(false);
    if (error) {
      setState({ kind: "error", message: error.message });
      return;
    }
    setState({ kind: "ready", rows: data ?? [] });
  }

  useEffect(() => {
    if (isSupabaseConfigured) {
      load();
    }
  }, []);

  const rows = state.kind === "ready" ? state.rows : [];

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (domainFilter !== "all" && r.domain !== domainFilter) return false;
      if (!q) return true;
      return (
        r.company_name?.toLowerCase().includes(q) ||
        r.domain?.toLowerCase().includes(q) ||
        r.notes?.toLowerCase().includes(q)
      );
    });
  }, [rows, query, domainFilter]);

  const grouped = useMemo(() => {
    const map: Record<ApplicationStatus, ApplicationRow[]> = {
      Draft: [],
      Applied: [],
      "Interview/Negotiation": [],
      Rejected: [],
    };
    for (const row of filteredRows) {
      if (map[row.status]) {
        map[row.status].push(row);
      }
    }
    return map;
  }, [filteredRows]);

  const totals = useMemo(() => {
    const t: Record<ApplicationStatus, number> = {
      Draft: 0,
      Applied: 0,
      "Interview/Negotiation": 0,
      Rejected: 0,
    };
    for (const row of rows) {
      if (t[row.status] !== undefined) t[row.status]++;
    }
    return t;
  }, [rows]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
      <header className="sticky top-0 z-10 bg-white/80 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1600px] mx-auto px-6 py-4 flex items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center text-white shadow-md">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
              </svg>
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">
                Application Tracker
              </h1>
              <p className="text-xs text-slate-500">
                {state.kind === "ready"
                  ? `${rows.length} ${rows.length === 1 ? "application" : "applications"} across ${STATUSES.length} stages`
                  : "Universal Vault"}
              </p>
            </div>
          </div>

          <div className="flex-1" />

          <div className="flex items-center gap-2">
            <div className="relative">
              <svg className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
              </svg>
              <input
                type="text"
                placeholder="Search…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-9 w-56 pl-8 pr-3 rounded-md border border-slate-200 bg-white text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              />
            </div>

            <select
              value={domainFilter}
              onChange={(e) =>
                setDomainFilter(e.target.value as "all" | ApplicationDomain)
              }
              className="h-9 px-2.5 rounded-md border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            >
              <option value="all">All domains</option>
              <option value="Job">Job</option>
              <option value="Rental">Rental</option>
              <option value="Startup">Startup</option>
              <option value="Freelance">Freelance</option>
            </select>

            <button
              onClick={load}
              disabled={refreshing || state.kind === "unconfigured"}
              className="h-9 px-3 rounded-md bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 transition-colors"
            >
              <svg
                className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1600px] mx-auto px-6 py-6">
        {state.kind === "unconfigured" && <UnconfiguredBanner />}
        {state.kind === "error" && <ErrorBanner message={state.message} onRetry={load} />}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {STATUSES.map((status) => (
            <Column
              key={status}
              status={status}
              total={totals[status]}
              rows={grouped[status]}
              isLoading={state.kind === "loading"}
            />
          ))}
        </div>
      </main>
    </div>
  );
}

function Column({
  status,
  rows,
  total,
  isLoading,
}: {
  status: ApplicationStatus;
  rows: ApplicationRow[];
  total: number;
  isLoading: boolean;
}) {
  const meta = STATUS_META[status];
  return (
    <section className="flex flex-col rounded-xl bg-white border border-slate-200 shadow-sm min-h-[400px]">
      <header
        className={`px-4 py-3 border-b border-slate-100 rounded-t-xl bg-gradient-to-b ${meta.accent}`}
      >
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
          <h2 className="text-sm font-semibold text-slate-800 flex-1">
            {meta.label}
          </h2>
          <span className={`text-xs font-medium text-slate-600 bg-white/60 ring-1 ${meta.ring} rounded-full px-2 py-0.5 min-w-[24px] text-center`}>
            {rows.length}
            {rows.length !== total && (
              <span className="text-slate-400"> / {total}</span>
            )}
          </span>
        </div>
      </header>

      <div className="flex-1 p-3 space-y-2 overflow-y-auto">
        {isLoading && (
          <>
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </>
        )}
        {!isLoading && rows.length === 0 && <EmptyState />}
        {!isLoading &&
          rows.map((row) => <ApplicationCard key={row.id} row={row} />)}
      </div>
    </section>
  );
}

function ApplicationCard({ row }: { row: ApplicationRow }) {
  const domainMeta =
    DOMAIN_META[row.domain] ?? {
      label: row.domain || "Other",
      bg: "bg-slate-100",
      text: "text-slate-700",
      emoji: "📄",
    };
  return (
    <article className="group rounded-lg border border-slate-200 bg-white px-3.5 py-3 hover:border-indigo-300 hover:shadow-md transition-all cursor-default">
      <div className="flex items-start justify-between gap-2 mb-2">
        <h3 className="font-semibold text-sm text-slate-900 leading-snug line-clamp-2">
          {row.company_name || "Untitled"}
        </h3>
        <span
          className={`shrink-0 inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded ${domainMeta.bg} ${domainMeta.text}`}
        >
          <span className="text-[11px] leading-none">{domainMeta.emoji}</span>
          {domainMeta.label}
        </span>
      </div>
      <div className="flex items-center justify-between text-[11px] text-slate-500">
        <span className="flex items-center gap-1">
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          {formatDate(row.date_applied)}
        </span>
        {row.url && (
          <a
            href={row.url}
            target="_blank"
            rel="noreferrer noopener"
            className="text-indigo-600 hover:text-indigo-700 hover:underline truncate max-w-[140px]"
            onClick={(e) => e.stopPropagation()}
          >
            {hostname(row.url)}
          </a>
        )}
      </div>
      {row.notes && (
        <p className="mt-2 text-xs text-slate-600 line-clamp-2 border-t border-slate-100 pt-2">
          {row.notes}
        </p>
      )}
    </article>
  );
}

function CardSkeleton() {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-3 animate-pulse">
      <div className="h-4 bg-slate-200 rounded w-3/4 mb-2" />
      <div className="h-3 bg-slate-100 rounded w-1/2" />
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-center">
      <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mb-2">
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
        </svg>
      </div>
      <p className="text-xs text-slate-400">No applications</p>
    </div>
  );
}

function UnconfiguredBanner() {
  return (
    <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <div className="font-semibold mb-1">Connect Supabase to load your tracker</div>
      <p className="text-amber-800">
        Set <code className="font-mono text-xs bg-amber-100 px-1 py-0.5 rounded">VITE_SUPABASE_URL</code> and{" "}
        <code className="font-mono text-xs bg-amber-100 px-1 py-0.5 rounded">VITE_SUPABASE_ANON_KEY</code>{" "}
        in your environment, then rebuild the extension. Your{" "}
        <code className="font-mono text-xs bg-amber-100 px-1 py-0.5 rounded">applications</code> table should
        have columns: <code className="font-mono text-xs">id</code>,{" "}
        <code className="font-mono text-xs">company_name</code>,{" "}
        <code className="font-mono text-xs">domain</code>,{" "}
        <code className="font-mono text-xs">status</code>,{" "}
        <code className="font-mono text-xs">date_applied</code>.
      </p>
    </div>
  );
}

function ErrorBanner({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 flex items-start gap-3">
      <svg className="w-5 h-5 shrink-0 text-rose-500 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.74-2.99l-6.93-12a2 2 0 00-3.48 0l-6.93 12A2 2 0 005.07 19z" />
      </svg>
      <div className="flex-1">
        <div className="font-semibold mb-0.5">Couldn't load applications</div>
        <p className="text-rose-800 break-words">{message}</p>
      </div>
      <button
        onClick={onRetry}
        className="shrink-0 px-3 py-1 rounded bg-rose-900 text-white text-xs font-medium hover:bg-rose-800"
      >
        Retry
      </button>
    </div>
  );
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "No date";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
