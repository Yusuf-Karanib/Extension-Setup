import { useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import {
  getAuthedSupabaseClient,
  getSupabaseClient,
  isSupabaseConfigured,
  type ApplicationDomain,
  type ApplicationRow,
  type ApplicationStatus,
  type Database,
  type SubmissionQueueDomain,
  type SubmissionQueueRow,
  type SubmissionQueueStatus,
} from "./lib/supabase";
import {
  loadExtensionSession,
  watchExtensionSession,
  type ExtensionSession,
} from "./lib/extensionSession";

const MASS_APPLY_MAX_BATCH = 100;

const QUEUE_DOMAINS: SubmissionQueueDomain[] = [
  "Job",
  "Rental",
  "Startup",
  "Freelance",
];

const QUEUE_STATUS_META: Record<
  SubmissionQueueStatus,
  { label: string; chip: string }
> = {
  pending: {
    label: "Pending",
    chip: "bg-slate-100 text-slate-700 ring-slate-200",
  },
  processing: {
    label: "Processing",
    chip: "bg-blue-50 text-blue-700 ring-blue-200",
  },
  completed: {
    label: "Completed",
    chip: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  },
  failed: {
    label: "Failed",
    chip: "bg-rose-50 text-rose-700 ring-rose-200",
  },
};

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

type DashboardTab = "tracker" | "discovery";

export default function Dashboard() {
  const [state, setState] = useState<LoadState>(
    isSupabaseConfigured ? { kind: "loading" } : { kind: "unconfigured" },
  );
  const [refreshing, setRefreshing] = useState(false);
  const [domainFilter, setDomainFilter] = useState<"all" | ApplicationDomain>(
    "all",
  );
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<DashboardTab>("tracker");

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
            {/* Tracker-only controls. Hidden on Discovery because the
                search/domain filter target the kanban rows; Discovery has
                its own per-tab filters and there's no global "refresh"
                concept for the static feed. */}
            {tab === "tracker" && (
              <>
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
              </>
            )}
          </div>
        </div>

        {/* Tab strip. Sits inside the sticky header so it stays visible
            while scrolling either view. */}
        <div className="max-w-[1600px] mx-auto px-6 flex items-center gap-1 -mb-px">
          <TabButton
            active={tab === "tracker"}
            onClick={() => setTab("tracker")}
            label="Tracker"
          />
          <TabButton
            active={tab === "discovery"}
            onClick={() => setTab("discovery")}
            label="Discovery"
          />
        </div>
      </header>

      <main className="max-w-[1600px] mx-auto px-6 py-6 space-y-6">
        {state.kind === "unconfigured" && <UnconfiguredBanner />}
        {state.kind === "error" && tab === "tracker" && (
          <ErrorBanner message={state.message} onRetry={load} />
        )}

        {tab === "tracker" && (
          <>
            {isSupabaseConfigured && <MassApplyPanel />}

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
          </>
        )}

        {tab === "discovery" && <DiscoveryPanel />}
      </main>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={
        "px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors " +
        (active
          ? "border-indigo-600 text-indigo-700"
          : "border-transparent text-slate-500 hover:text-slate-800")
      }
    >
      {label}
    </button>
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

// ---------------------------------------------------------------------------
// Mass Apply
//
// Lets the user paste a list of URLs (comma- or newline-separated), drops
// them into `submission_queue`, and renders a live status table backed by
// Supabase Realtime. The Edge Function picks up each new row on insert and
// dispatches it to /api/process; the worker writes status + logs back as
// it progresses, and the postgres_changes subscription keeps the table in
// sync without polling.
// ---------------------------------------------------------------------------

function MassApplyPanel() {
  const [session, setSession] = useState<ExtensionSession | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);

  // Initial load + live updates when the popup signs in/out, plus a
  // self-expiring timer so a long-open dashboard transitions to the
  // signed-out state at the moment the JWT ages out (otherwise inserts
  // and Realtime would silently start failing with no UI signal until
  // the popup rotates the session).
  useEffect(() => {
    let cancelled = false;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;

    function scheduleExpiry(s: ExtensionSession | null) {
      if (expiryTimer) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      if (!s || s.expiresAtMs === null) return;
      // setTimeout's max delay caps at ~24.8 days; if the token is
      // somehow further out than that we just don't schedule and rely
      // on a future re-mount or storage event.
      const delay = s.expiresAtMs - Date.now();
      if (delay <= 0 || delay > 2_147_483_647) return;
      expiryTimer = setTimeout(() => {
        if (!cancelled) setSession(null);
      }, delay);
    }

    loadExtensionSession().then((s) => {
      if (cancelled) return;
      setSession(s);
      setSessionLoaded(true);
      scheduleExpiry(s);
    });
    const off = watchExtensionSession((s) => {
      if (cancelled) return;
      setSession(s);
      scheduleExpiry(s);
    });
    return () => {
      cancelled = true;
      if (expiryTimer) clearTimeout(expiryTimer);
      off();
    };
  }, []);

  if (!sessionLoaded) {
    return (
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <div className="h-5 w-40 bg-slate-100 rounded animate-pulse" />
      </section>
    );
  }

  if (!session) return <MassApplySignedOut />;

  return <MassApplyAuthed session={session} />;
}

function MassApplySignedOut() {
  return (
    <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
      <h2 className="text-base font-semibold text-slate-900 mb-1">
        Mass Apply
      </h2>
      <p className="text-sm text-slate-600">
        Sign in from the extension popup to queue applications. Once signed
        in, paste a list of URLs here and the cloud worker will fill and
        submit each one in turn.
      </p>
    </section>
  );
}

function MassApplyAuthed({ session }: { session: ExtensionSession }) {
  // One client per session; recreated when the user signs out and back in
  // so a stale JWT can't keep a half-dead websocket alive.
  const client = useMemo(
    () => getAuthedSupabaseClient(session.accessToken),
    [session.accessToken],
  );

  if (!client) {
    return (
      <section className="rounded-xl bg-white border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        Supabase isn't configured for the dashboard build.
      </section>
    );
  }

  return (
    <section className="rounded-xl bg-white border border-slate-200 shadow-sm">
      <header className="px-5 py-4 border-b border-slate-100">
        <h2 className="text-base font-semibold text-slate-900">Mass Apply</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Paste application URLs and the cloud worker will fill + submit
          each one. Status updates here in real time as the worker reports
          back.
        </p>
      </header>

      <MassApplyForm client={client} session={session} />
      <MassApplyQueue client={client} session={session} />
    </section>
  );
}

function MassApplyForm({
  client,
  session,
}: {
  client: SupabaseClient<Database>;
  session: ExtensionSession;
}) {
  const [text, setText] = useState("");
  const [domain, setDomain] = useState<SubmissionQueueDomain>("Job");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastQueued, setLastQueued] = useState<number | null>(null);

  // Cheap parser preview so the user can see exactly which URLs the
  // backend will receive before they click submit.
  const parsed = useMemo(() => parseUrls(text), [text]);
  const overLimit = parsed.urls.length > MASS_APPLY_MAX_BATCH;

  async function handleSubmit() {
    setError(null);
    setLastQueued(null);
    if (parsed.urls.length === 0) {
      setError("No valid http(s) URLs found in the input.");
      return;
    }
    if (overLimit) {
      setError(
        `Limit ${MASS_APPLY_MAX_BATCH} URLs per batch (got ${parsed.urls.length}).`,
      );
      return;
    }
    setSubmitting(true);
    const rows: Database["public"]["Tables"]["submission_queue"]["Insert"][] =
      parsed.urls.map((u) => ({
        user_id: session.userId,
        target_url: u,
        domain_type: domain,
      }));
    // postgrest-js v2.105's typed `.insert()` overload occasionally
    // collapses the values param to `never` when the calling client is
    // typed but the table-level inference loses the row type through the
    // builder chain. The runtime is unaffected — we cast through
    // `unknown` so the explicitly-typed `rows` variable above is the
    // source of truth for what's actually sent.
    const { error: insertError } = await client
      .from("submission_queue")
      .insert(rows as unknown as never);
    setSubmitting(false);
    if (insertError) {
      setError(insertError.message);
      return;
    }
    setLastQueued(rows.length);
    setText("");
  }

  return (
    <div className="px-5 py-4 border-b border-slate-100 space-y-3">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={"https://jobs.example.com/apply/123\nhttps://other.example.com/apply, https://third.example.com/apply"}
        rows={5}
        spellCheck={false}
        className="w-full text-sm font-mono rounded-md border border-slate-200 bg-white px-3 py-2 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-y"
      />

      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs text-slate-600 flex items-center gap-2">
          Domain
          <select
            value={domain}
            onChange={(e) =>
              setDomain(e.target.value as SubmissionQueueDomain)
            }
            className="h-8 px-2 rounded-md border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
          >
            {QUEUE_DOMAINS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>

        <div className="text-xs text-slate-500">
          {parsed.urls.length} valid URL{parsed.urls.length === 1 ? "" : "s"}
          {parsed.invalidCount > 0 && (
            <span className="text-amber-600">
              {" "}
              · {parsed.invalidCount} ignored
            </span>
          )}
          {overLimit && (
            <span className="text-rose-600">
              {" "}
              · over {MASS_APPLY_MAX_BATCH} limit
            </span>
          )}
        </div>

        <div className="flex-1" />

        <button
          onClick={handleSubmit}
          disabled={submitting || parsed.urls.length === 0 || overLimit}
          className="h-9 px-4 rounded-md bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting
            ? "Queueing…"
            : `Queue ${parsed.urls.length || ""} URL${parsed.urls.length === 1 ? "" : "s"}`}
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </div>
      )}
      {lastQueued !== null && !error && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Queued {lastQueued} URL{lastQueued === 1 ? "" : "s"}. The worker
          will pick them up shortly.
        </div>
      )}
    </div>
  );
}

function MassApplyQueue({
  client,
  session,
}: {
  client: SupabaseClient<Database>;
  session: ExtensionSession;
}) {
  const [rows, setRows] = useState<SubmissionQueueRow[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Hold the channel in a ref so StrictMode's double-mount in dev doesn't
  // leak websockets — we tear down the previous channel before opening a
  // new one.
  const channelRef = useRef<RealtimeChannel | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadInitial() {
      setLoadState("loading");
      const { data, error } = await client
        .from("submission_queue")
        .select("*")
        .eq("user_id", session.userId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (cancelled) return;
      if (error) {
        setErrorMessage(error.message);
        setLoadState("error");
        return;
      }
      // Reconcile with anything Realtime delivered while the select was
      // in flight. Without this, a row that the worker UPDATEd between
      // subscribe and select-resolve gets overwritten by the older
      // snapshot from the select. We keep the row with the newer
      // updated_at on each id collision.
      setRows((prev) => reconcileQueueRows(data ?? [], prev));
      setLoadState("ready");
    }

    loadInitial();

    // postgres_changes subscription. Filter is server-side so we don't
    // receive other users' rows even though the schema is multi-tenant.
    const channel = client
      .channel(`submission_queue:${session.userId}`)
      .on(
        // @ts-expect-error - supabase-js type for postgres_changes is
        // narrower than the runtime accepts (the second arg is a literal
        // 'postgres_changes', and the typings demand a generic that we
        // don't need here).
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "submission_queue",
          filter: `user_id=eq.${session.userId}`,
        },
        (payload: {
          eventType: "INSERT" | "UPDATE" | "DELETE";
          new: SubmissionQueueRow | null;
          old: SubmissionQueueRow | null;
        }) => {
          setRows((prev) => mergeRealtimeRow(prev, payload));
        },
      )
      .subscribe();

    channelRef.current = channel;

    return () => {
      cancelled = true;
      if (channelRef.current) {
        client.removeChannel(channelRef.current).catch(() => {});
        channelRef.current = null;
      }
    };
  }, [client, session.userId]);

  if (loadState === "loading") {
    return (
      <div className="px-5 py-6 text-sm text-slate-500">Loading queue…</div>
    );
  }
  if (loadState === "error") {
    return (
      <div className="px-5 py-4 text-sm text-rose-700 bg-rose-50 border-t border-rose-200">
        Couldn't load queue: {errorMessage}
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div className="px-5 py-8 text-center text-sm text-slate-400">
        No submissions yet. Paste URLs above and click Queue to start.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-500 text-[11px] uppercase tracking-wide">
          <tr>
            <th className="text-left font-medium px-5 py-2">URL</th>
            <th className="text-left font-medium px-3 py-2">Domain</th>
            <th className="text-left font-medium px-3 py-2">Status</th>
            <th className="text-left font-medium px-3 py-2">Updated</th>
            <th className="text-left font-medium px-5 py-2">Last log</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <QueueRow key={r.id} row={r} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function QueueRow({ row }: { row: SubmissionQueueRow }) {
  const meta = QUEUE_STATUS_META[row.status];
  const screenshotUrl = useMemo(
    () => extractScreenshotUrl(row.logs),
    [row.logs],
  );
  const lastLog = row.logs?.[row.logs.length - 1];
  return (
    <tr className="hover:bg-slate-50">
      <td className="px-5 py-2">
        <a
          href={row.target_url}
          target="_blank"
          rel="noreferrer noopener"
          className="text-indigo-600 hover:underline break-all"
          title={row.target_url}
        >
          {hostname(row.target_url)}
        </a>
      </td>
      <td className="px-3 py-2 text-slate-600 text-xs">{row.domain_type}</td>
      <td className="px-3 py-2">
        <span
          className={`inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-full ring-1 ${meta.chip}`}
        >
          {meta.label}
        </span>
      </td>
      <td className="px-3 py-2 text-slate-500 text-xs whitespace-nowrap">
        {formatRelative(row.updated_at)}
      </td>
      <td className="px-5 py-2 text-xs text-slate-600 max-w-[480px]">
        <div className="line-clamp-2 break-words">
          {lastLog ? lastLog.message : "—"}
        </div>
        {screenshotUrl && (
          <a
            href={screenshotUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="text-rose-600 hover:underline text-[11px] mt-0.5 inline-block"
          >
            View failure screenshot
          </a>
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------
//
// "Discovery" is a curated feed of trending opportunities across the four
// vault domains. Each card has a Quick Apply button that drops a single
// row into the same `submission_queue` table that Mass Apply uses, so the
// existing headless worker picks it up unchanged — the user never leaves
// the dashboard. Status updates land in the Mass Apply queue table on the
// Tracker tab; we keep ephemeral per-card state here purely for
// immediate-feedback UX (queueing → queued, or error).
//
// The listings are static mock data for now. The shape mirrors what an
// RSS / aggregator feed would return, so swapping in a real source later
// is just rewriting `loadDiscoveryListings`.

interface DiscoveryListing {
  id: string;
  domain: SubmissionQueueDomain;
  title: string;
  org: string;
  location: string;
  meta: string;
  tags: string[];
  applyUrl: string;
  postedLabel: string;
  source: string;
}

const MOCK_LISTINGS: DiscoveryListing[] = [
  {
    id: "job-anthropic-fe",
    domain: "Job",
    title: "Senior Frontend Engineer",
    org: "Anthropic",
    location: "San Francisco · Hybrid",
    meta: "$210k–$285k",
    tags: ["TypeScript", "React", "Next.js"],
    applyUrl: "https://jobs.example.com/anthropic/senior-frontend",
    postedLabel: "2d ago",
    source: "Greenhouse",
  },
  {
    id: "job-stripe-be",
    domain: "Job",
    title: "Backend Engineer, Payments",
    org: "Stripe",
    location: "Remote · US",
    meta: "$195k–$260k",
    tags: ["Go", "Postgres", "Kafka"],
    applyUrl: "https://jobs.example.com/stripe/backend-payments",
    postedLabel: "5h ago",
    source: "Lever",
  },
  {
    id: "job-linear-design",
    domain: "Job",
    title: "Product Designer",
    org: "Linear",
    location: "Remote · Worldwide",
    meta: "$160k–$220k",
    tags: ["Figma", "Design Systems", "Prototyping"],
    applyUrl: "https://jobs.example.com/linear/product-designer",
    postedLabel: "1d ago",
    source: "Workable",
  },
  {
    id: "rental-mission-2br",
    domain: "Rental",
    title: "2BR loft, Mission",
    org: "Bayview Realty",
    location: "San Francisco · 94110",
    meta: "$4,650/mo",
    tags: ["Pets ok", "In-unit laundry", "Available May 15"],
    applyUrl: "https://rentals.example.com/sf/mission-2br-loft",
    postedLabel: "3d ago",
    source: "Zillow",
  },
  {
    id: "rental-williamsburg-1br",
    domain: "Rental",
    title: "1BR, Williamsburg",
    org: "Northside Properties",
    location: "Brooklyn · 11211",
    meta: "$3,200/mo",
    tags: ["No pets", "Doorman", "Available now"],
    applyUrl: "https://rentals.example.com/nyc/williamsburg-1br",
    postedLabel: "12h ago",
    source: "StreetEasy",
  },
  {
    id: "startup-yc-w26-vault",
    domain: "Startup",
    title: "Seed round — VaultOps",
    org: "Y Combinator W26",
    location: "Remote-first",
    meta: "$2.5M target · $25k min check",
    tags: ["DevTools", "B2B SaaS", "AI"],
    applyUrl: "https://startups.example.com/vaultops/seed",
    postedLabel: "1d ago",
    source: "AngelList",
  },
  {
    id: "startup-cera-series-a",
    domain: "Startup",
    title: "Series A — Cera Health",
    org: "Cera",
    location: "London",
    meta: "$18M target · $250k min check",
    tags: ["Healthcare", "Marketplace"],
    applyUrl: "https://startups.example.com/cera/series-a",
    postedLabel: "4d ago",
    source: "Crunchbase",
  },
  {
    id: "freelance-shopify-migration",
    domain: "Freelance",
    title: "Shopify → Next.js migration",
    org: "Northwind Goods",
    location: "Remote",
    meta: "$8,000 fixed · 3 weeks",
    tags: ["Next.js", "Shopify", "Storefront API"],
    applyUrl: "https://freelance.example.com/projects/northwind-shopify",
    postedLabel: "6h ago",
    source: "Toptal",
  },
  {
    id: "freelance-rag-eval",
    domain: "Freelance",
    title: "RAG eval harness build-out",
    org: "Quanta Labs",
    location: "Remote · US/EU",
    meta: "$120/hr · 40hr/wk · 8 weeks",
    tags: ["Python", "LLM", "Evals"],
    applyUrl: "https://freelance.example.com/projects/quanta-rag-evals",
    postedLabel: "2d ago",
    source: "Contra",
  },
];

// Returns mock listings synchronously today; written as an async function
// so swapping in a real RSS / aggregator fetch later is a one-line change
// and the calling component already handles the loading state.
async function loadDiscoveryListings(): Promise<DiscoveryListing[]> {
  return MOCK_LISTINGS;
}

function DiscoveryPanel() {
  const [session, setSession] = useState<ExtensionSession | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);

  // Mirrors MassApplyPanel: load + watch + self-expiring timer so a
  // long-open dashboard transitions to signed-out the moment the JWT
  // ages out, instead of silently failing on the next Quick Apply
  // insert.
  useEffect(() => {
    let cancelled = false;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;

    function scheduleExpiry(s: ExtensionSession | null) {
      if (expiryTimer) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      if (!s || s.expiresAtMs === null) return;
      const delay = s.expiresAtMs - Date.now();
      // setTimeout caps at ~24.8d; if the token is somehow further out
      // we skip the schedule and rely on a future remount or storage
      // event to refresh us.
      if (delay <= 0 || delay > 2_147_483_647) return;
      expiryTimer = setTimeout(() => {
        if (!cancelled) setSession(null);
      }, delay);
    }

    loadExtensionSession().then((s) => {
      if (cancelled) return;
      setSession(s);
      setSessionLoaded(true);
      scheduleExpiry(s);
    });
    const off = watchExtensionSession((s) => {
      if (cancelled) return;
      setSession(s);
      scheduleExpiry(s);
    });
    return () => {
      cancelled = true;
      if (expiryTimer) clearTimeout(expiryTimer);
      off();
    };
  }, []);

  if (!isSupabaseConfigured) {
    return (
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-1">
          Discovery
        </h2>
        <p className="text-sm text-slate-600">
          Configure Supabase in the extension to enable Quick Apply.
        </p>
      </section>
    );
  }
  if (!sessionLoaded) {
    return (
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <div className="h-5 w-40 bg-slate-100 rounded animate-pulse" />
      </section>
    );
  }
  if (!session) return <DiscoverySignedOut />;
  return <DiscoveryAuthed session={session} />;
}

function DiscoverySignedOut() {
  return (
    <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
      <h2 className="text-base font-semibold text-slate-900 mb-1">
        Discovery
      </h2>
      <p className="text-sm text-slate-600">
        Sign in from the extension popup to browse trending opportunities and
        Quick Apply with one click — the cloud worker submits on your behalf.
      </p>
    </section>
  );
}

// Per-listing UI state for the Quick Apply button. We do NOT persist
// these — switching tabs or refreshing resets them. The authoritative
// status of any submission lives in `submission_queue` and is rendered
// by the Mass Apply queue table on the Tracker tab.
type QuickApplyState =
  | { kind: "idle" }
  | { kind: "queueing" }
  | { kind: "queued" }
  | { kind: "error"; message: string };

function DiscoveryAuthed({ session }: { session: ExtensionSession }) {
  const client = useMemo(
    () => getAuthedSupabaseClient(session.accessToken),
    [session.accessToken],
  );

  const [listings, setListings] = useState<DiscoveryListing[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [domainFilter, setDomainFilter] =
    useState<"all" | SubmissionQueueDomain>("all");
  const [statuses, setStatuses] = useState<Record<string, QuickApplyState>>({});
  // Synchronous in-flight set. setState is async — two rapid clicks can
  // both see `statuses[id].kind === "idle"` and both call `.insert()`
  // before React re-renders. Mutating this ref is synchronous, so the
  // second click sees `inFlight.current.has(id)` immediately and bails.
  const inFlight = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    loadDiscoveryListings()
      .then((rows) => {
        if (!cancelled) setListings(rows);
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setLoadError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    if (!listings) return [];
    if (domainFilter === "all") return listings;
    return listings.filter((l) => l.domain === domainFilter);
  }, [listings, domainFilter]);

  async function quickApply(listing: DiscoveryListing) {
    if (!client) return;
    // Synchronous double-submit guard. The DB has no unique constraint
    // on (user, url) so this ref-based check is the only thing standing
    // between a panicked double-click and two queue rows.
    if (inFlight.current.has(listing.id)) return;
    const current = statuses[listing.id]?.kind;
    if (current === "queued") return;
    inFlight.current.add(listing.id);

    setStatuses((s) => ({ ...s, [listing.id]: { kind: "queueing" } }));

    const row: Database["public"]["Tables"]["submission_queue"]["Insert"] = {
      user_id: session.userId,
      target_url: listing.applyUrl,
      domain_type: listing.domain,
    };
    // Same `as unknown as never` cast pattern as MassApplyForm — see the
    // comment there for the postgrest-js typing rationale.
    const { error } = await client
      .from("submission_queue")
      .insert(row as unknown as never);

    if (error) {
      // Release the in-flight slot so the user can retry after fixing
      // whatever the error was (expired token, RLS, network, etc.).
      inFlight.current.delete(listing.id);
      setStatuses((s) => ({
        ...s,
        [listing.id]: { kind: "error", message: error.message },
      }));
      return;
    }
    // Successful insert: keep the id in `inFlight` permanently so
    // subsequent clicks (even after the React state shows "queued") are
    // belt-and-suspenders blocked.
    setStatuses((s) => ({ ...s, [listing.id]: { kind: "queued" } }));
  }

  if (!client) {
    return (
      <section className="rounded-xl bg-white border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        Supabase isn't configured for the dashboard build.
      </section>
    );
  }

  return (
    <section className="rounded-xl bg-white border border-slate-200 shadow-sm">
      <header className="px-5 py-4 border-b border-slate-100 flex items-center gap-3">
        <div className="flex-1">
          <h2 className="text-base font-semibold text-slate-900">Discovery</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Trending opportunities across jobs, rentals, startups, and
            freelance gigs. Click Quick Apply to dispatch the cloud worker
            without leaving the dashboard.
          </p>
        </div>
        <select
          value={domainFilter}
          onChange={(e) =>
            setDomainFilter(e.target.value as "all" | SubmissionQueueDomain)
          }
          className="h-8 px-2 rounded-md border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
        >
          <option value="all">All domains</option>
          {QUEUE_DOMAINS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </header>

      {loadError && (
        <div className="px-5 py-3 text-sm text-rose-700 bg-rose-50 border-b border-rose-100">
          Couldn't load listings: {loadError}
        </div>
      )}

      {listings === null ? (
        <div className="px-5 py-10 text-sm text-slate-500 text-center">
          Loading listings…
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-5 py-10 text-sm text-slate-500 text-center">
          No listings in this domain right now. Check back soon.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {filtered.map((l) => (
            <DiscoveryListingRow
              key={l.id}
              listing={l}
              status={statuses[l.id] ?? { kind: "idle" }}
              onQuickApply={() => quickApply(l)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function DiscoveryListingRow({
  listing,
  status,
  onQuickApply,
}: {
  listing: DiscoveryListing;
  status: QuickApplyState;
  onQuickApply: () => void;
}) {
  const meta = DOMAIN_META[listing.domain];
  const disabled = status.kind === "queueing" || status.kind === "queued";

  let buttonLabel: string;
  if (status.kind === "queueing") buttonLabel = "Queueing…";
  else if (status.kind === "queued") buttonLabel = "Queued ✓";
  else buttonLabel = "Quick Apply";

  return (
    <li className="px-5 py-4 flex items-start gap-4 hover:bg-slate-50/50 transition-colors">
      <div
        className={`shrink-0 w-10 h-10 rounded-lg ${meta.bg} ${meta.text} flex items-center justify-center text-lg`}
        aria-hidden="true"
      >
        {meta.emoji}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-slate-900 text-sm">
            {listing.title}
          </span>
          <span className="text-slate-500 text-sm">· {listing.org}</span>
          <span
            className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded ${meta.bg} ${meta.text}`}
          >
            {meta.label}
          </span>
        </div>

        <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
          <span>{listing.location}</span>
          <span>·</span>
          <span className="font-medium text-slate-700">{listing.meta}</span>
          <span>·</span>
          <span>{listing.postedLabel}</span>
          <span>·</span>
          <span className="italic">{listing.source}</span>
        </div>

        {listing.tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {listing.tags.map((tag) => (
              <span
                key={tag}
                className="text-[11px] px-1.5 py-0.5 rounded border border-slate-200 bg-white text-slate-600"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {status.kind === "error" && (
          <div className="mt-2 text-xs text-rose-700">
            Couldn't queue: {status.message}
          </div>
        )}
        {status.kind === "queued" && (
          <div className="mt-2 text-xs text-emerald-700">
            Queued. Track progress on the Tracker tab → Mass Apply.
          </div>
        )}
      </div>

      <div className="shrink-0 flex flex-col items-end gap-1.5">
        <button
          onClick={onQuickApply}
          disabled={disabled}
          className={
            "h-9 px-3.5 rounded-md text-sm font-medium transition-colors " +
            (status.kind === "queued"
              ? "bg-emerald-600 text-white cursor-default"
              : status.kind === "queueing"
                ? "bg-indigo-300 text-white cursor-wait"
                : "bg-indigo-600 text-white hover:bg-indigo-500")
          }
        >
          {buttonLabel}
        </button>
        <a
          href={listing.applyUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="text-[11px] text-slate-500 hover:text-slate-800 hover:underline"
        >
          View listing ↗
        </a>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseUrls(text: string): { urls: string[]; invalidCount: number } {
  // Split on commas, semicolons, and any whitespace (including newlines).
  // Tolerates accidental wrapping in quotes / surrounding markdown.
  const tokens = text
    .split(/[\s,;]+/)
    .map((t) => t.replace(/^["'<(\[]+|["'>)\]]+$/g, "").trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const urls: string[] = [];
  let invalidCount = 0;
  for (const t of tokens) {
    try {
      const u = new URL(t);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        invalidCount++;
        continue;
      }
      const norm = u.toString();
      if (seen.has(norm)) continue;
      seen.add(norm);
      urls.push(norm);
    } catch {
      invalidCount++;
    }
  }
  return { urls, invalidCount };
}

// Merge two snapshots of submission_queue rows for the same user,
// keeping the entry with the newer `updated_at` on each id collision.
// Used to fold the initial select result into any Realtime events that
// arrived before the select returned.
function reconcileQueueRows(
  a: SubmissionQueueRow[],
  b: SubmissionQueueRow[],
): SubmissionQueueRow[] {
  const byId = new Map<string, SubmissionQueueRow>();
  for (const r of a) byId.set(r.id, r);
  for (const r of b) {
    const existing = byId.get(r.id);
    if (!existing) {
      byId.set(r.id, r);
      continue;
    }
    const aMs = Date.parse(existing.updated_at);
    const bMs = Date.parse(r.updated_at);
    // Prefer the newer one. Ties (same ms) keep the second source — the
    // realtime event — since it represents the most recent server push.
    if (Number.isFinite(bMs) && (!Number.isFinite(aMs) || bMs >= aMs)) {
      byId.set(r.id, r);
    }
  }
  return Array.from(byId.values()).sort((x, y) => {
    const xMs = Date.parse(x.created_at);
    const yMs = Date.parse(y.created_at);
    return (Number.isFinite(yMs) ? yMs : 0) - (Number.isFinite(xMs) ? xMs : 0);
  });
}

function mergeRealtimeRow(
  prev: SubmissionQueueRow[],
  payload: {
    eventType: "INSERT" | "UPDATE" | "DELETE";
    new: SubmissionQueueRow | null;
    old: SubmissionQueueRow | null;
  },
): SubmissionQueueRow[] {
  if (payload.eventType === "DELETE") {
    const id = payload.old?.id;
    if (!id) return prev;
    return prev.filter((r) => r.id !== id);
  }
  const next = payload.new;
  if (!next) return prev;
  const idx = prev.findIndex((r) => r.id === next.id);
  if (idx >= 0) {
    const copy = prev.slice();
    copy[idx] = next;
    return copy;
  }
  // INSERT: prepend so newest sits on top, matching the initial load order.
  return [next, ...prev];
}

// The worker writes failure screenshots into the logs array as
//   { level: "info", message: "failure_screenshot=<url>" }
// We surface the most recent one so the user can click straight through
// from the row.
function extractScreenshotUrl(
  logs: SubmissionQueueRow["logs"],
): string | null {
  if (!Array.isArray(logs)) return null;
  for (let i = logs.length - 1; i >= 0; i--) {
    const m = logs[i]?.message ?? "";
    const match = /^failure_screenshot=(.+)$/.exec(m);
    if (match && match[1]) return match[1];
  }
  return null;
}

function formatRelative(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const diff = Date.now() - t;
  const sec = Math.round(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(iso).toLocaleDateString();
}
