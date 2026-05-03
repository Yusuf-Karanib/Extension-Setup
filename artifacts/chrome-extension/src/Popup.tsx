import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import DocumentParser from "./components/DocumentParser";
import ResumePaste from "./components/ResumePaste";
import { showToast } from "./lib/toast";
import {
  DEFAULT_DEALBREAKERS,
  loadDealbreakers,
  saveDealbreakers,
  watchDealbreakers,
  type Dealbreakers,
} from "./lib/dealbreakers";
import {
  DEFAULT_DATA,
  type FreelanceData,
  type JobsData,
  type RentalsData,
  type StartupsData,
  type TabId,
  type VaultData,
} from "./lib/vault";
import {
  addPersona,
  deletePersona,
  getActivePersona,
  loadPersonaState,
  renamePersona,
  savePersonaState,
  setActivePersona,
  updateActivePersonaData,
  watchPersonaState,
  type PersonaState,
} from "./lib/personas";
import {
  loadCustomQA,
  makeQAId,
  saveCustomQA,
  watchCustomQA,
  type CustomQA,
} from "./lib/customQA";
import {
  computeMatch,
  type MatchResult,
  type ScrapedPage,
} from "./lib/page-analysis";

type PopupTab = TabId | "qa" | "networking";

const TABS: { id: PopupTab; label: string; icon: ReactNode }[] = [
  {
    id: "jobs",
    label: "Jobs",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v2m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
      </svg>
    ),
  },
  {
    id: "rentals",
    label: "Rentals",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    id: "startups",
    label: "Startups",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
      </svg>
    ),
  },
  {
    id: "freelance",
    label: "Freelance",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
      </svg>
    ),
  },
  {
    id: "qa",
    label: "Q&A",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
      </svg>
    ),
  },
  {
    id: "networking",
    label: "Network",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6 5.87v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2m8-10a4 4 0 100-8 4 4 0 000 8zm6-2a3 3 0 100-6 3 3 0 000 6z" />
      </svg>
    ),
  },
];

function openDashboard(): void {
  if (typeof chrome !== "undefined" && chrome.tabs?.create && chrome.runtime?.getURL) {
    chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
    return;
  }
  window.open("/dashboard.html", "_blank", "noopener,noreferrer");
}

function openAddField(): void {
  if (typeof chrome !== "undefined" && chrome.tabs?.create && chrome.runtime?.getURL) {
    chrome.tabs.create({ url: chrome.runtime.getURL("add-field.html") });
    return;
  }
  window.open("/add-field.html", "_blank", "noopener,noreferrer");
}

export default function Popup() {
  const [activeTab, setActiveTab] = useState<PopupTab>("jobs");
  const [personaState, setPersonaState] = useState<PersonaState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showMassSubmit, setShowMassSubmit] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNextSave = useRef(false);

  // The active persona's VaultData is the source the rest of the popup
  // (forms, MatchScore, parsers) reads from. Switching personas swaps this
  // out and the legacy STORAGE_KEY mirror is rewritten on save, so the
  // content script auto-fills only the active persona's data.
  const activePersona = personaState ? getActivePersona(personaState) : null;
  const data: VaultData = activePersona?.data ?? DEFAULT_DATA;

  /** Compatibility wrapper that lets every existing call site keep using
   *  setData(next) / setData(prev => next) — under the hood we route the
   *  change into the active persona via updateActivePersonaData. */
  function setData(updater: VaultData | ((prev: VaultData) => VaultData)): void {
    setPersonaState((prev) => {
      if (!prev) return prev;
      const active = getActivePersona(prev);
      const nextData =
        typeof updater === "function"
          ? (updater as (p: VaultData) => VaultData)(active.data)
          : updater;
      return updateActivePersonaData(prev, nextData);
    });
  }

  useEffect(() => {
    loadPersonaState().then((state) => {
      setPersonaState(state);
      setLoaded(true);
      // First-load mirror: persist now so the legacy STORAGE_KEY reflects
      // the (possibly migrated) active persona before the user types
      // anything. This makes the content script work on a brand-new install
      // even before the first edit.
      savePersonaState(state).catch(() => {
        // ignore — best effort
      });
    });
  }, []);

  // Cross-popup / cross-tab sync. If another popup or the dashboard mutates
  // the persona list, mirror that here without echoing back.
  useEffect(() => {
    return watchPersonaState((next) => {
      skipNextSave.current = true;
      setPersonaState(next);
    });
  }, []);

  useEffect(() => {
    if (!loaded || !personaState) return;
    if (skipNextSave.current) {
      skipNextSave.current = false;
      return;
    }
    setSaveStatus("saving");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const snapshot = personaState;
    saveTimer.current = setTimeout(async () => {
      try {
        await savePersonaState(snapshot);
        setSaveStatus("saved");
        if (statusTimer.current) clearTimeout(statusTimer.current);
        statusTimer.current = setTimeout(() => setSaveStatus("idle"), 1500);
      } catch (err) {
        setSaveStatus("idle");
        showToast({
          kind: "error",
          title: "Couldn't save vault",
          description: err instanceof Error ? err.message : "Try again.",
        });
      }
    }, 400);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [personaState, loaded]);

  function updateField<K extends TabId>(
    tab: K,
    field: keyof VaultData[K],
    value: string,
  ) {
    setData((prev) => ({
      ...prev,
      [tab]: { ...prev[tab], [field]: value },
    }));
  }

  /** Apply a structural change to the persona list (switch active, add,
   *  rename, delete) and persist immediately — bypassing the 400ms field
   *  debounce. This is the isolation guarantee: switching personas must
   *  rewrite the legacy STORAGE_KEY mirror BEFORE the user can trigger
   *  autofill, otherwise the content script could autofill stale data
   *  from the previous persona for up to 400ms. */
  function commitPersonaChange(
    next: PersonaState | null | undefined,
  ): void {
    if (!next) return;
    skipNextSave.current = true; // prevent debounced effect from re-saving
    setPersonaState(next);
    void savePersonaState(next).catch(() => {
      // ignore — best effort; next field edit will retry the mirror
    });
  }

  function handleSelectPersona(id: string): void {
    if (!personaState) return;
    commitPersonaChange(setActivePersona(personaState, id));
  }

  function handleAddPersona(): void {
    if (!personaState) return;
    const name = window.prompt(
      "Name for the new persona (e.g. 'Web Developer', 'Graphic Designer'):",
      "",
    );
    if (name === null) return; // user cancelled
    const trimmed = name.trim();
    if (!trimmed) return;
    commitPersonaChange(addPersona(personaState, trimmed));
  }

  function handleRenamePersona(): void {
    if (!personaState || !activePersona) return;
    const name = window.prompt("Rename persona:", activePersona.name);
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    commitPersonaChange(renamePersona(personaState, activePersona.id, trimmed));
  }

  function handleDeletePersona(): void {
    if (!personaState || !activePersona) return;
    if (personaState.personas.length <= 1) return;
    const ok = window.confirm(
      `Delete persona "${activePersona.name}"? Its vault data will be lost.`,
    );
    if (!ok) return;
    commitPersonaChange(deletePersona(personaState, activePersona.id));
  }

  return (
    <div className="w-[400px] min-h-[520px] bg-white font-sans text-sm text-gray-800 flex flex-col">
      <header className="bg-gradient-to-r from-cyan-500 via-sky-500 to-blue-600 px-4 py-3 flex items-center gap-2">
        <div className="w-7 h-7 rounded-md bg-white/20 flex items-center justify-center">
          <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>
        <div className="flex-1">
          <h1 className="text-white font-semibold leading-tight tracking-tight">Universal Vault</h1>
          <p className="text-cyan-100 text-[11px] leading-tight">Your details, ready to autofill</p>
        </div>
        <SaveStatusBadge status={saveStatus} />
        <button
          onClick={openDashboard}
          title="Open Application Tracker"
          className="ml-1 inline-flex items-center gap-1 text-[11px] font-medium text-white bg-white/15 hover:bg-white/25 transition-colors rounded-md px-2 py-1"
        >
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h10M4 18h16" />
          </svg>
          Tracker
        </button>
        <button
          onClick={() => setShowMassSubmit(true)}
          title="Mass Submit Queue"
          className="ml-1 inline-flex items-center gap-1 text-[11px] font-medium text-white bg-white/15 hover:bg-white/25 transition-colors rounded-md px-2 py-1"
        >
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7M5 5l7 7-7 7" />
          </svg>
          Queue
        </button>
        <button
          onClick={openAddField}
          title="Add custom field"
          aria-label="Add custom field"
          className="ml-1 inline-flex items-center justify-center w-7 h-7 text-white bg-white/15 hover:bg-white/25 transition-colors rounded-md"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
          </svg>
        </button>
      </header>

      {/* Persona switcher: a freelancer might have separate "Web Developer"
          and "Graphic Designer" personas with different rates and links.
          Switching the dropdown rewrites the legacy mirror key, so the
          content script auto-fills only the currently-active persona's
          data on the page. */}
      <PersonaSwitcher
        state={personaState}
        onSelect={handleSelectPersona}
        onAdd={handleAddPersona}
        onRename={handleRenamePersona}
        onDelete={handleDeletePersona}
      />

      {showMassSubmit ? (
        <MassSubmitPanel
          vault={data}
          vaultId={activePersona?.id ?? ""}
          onClose={() => setShowMassSubmit(false)}
        />
      ) : (
      <>
      <nav className="grid grid-cols-6 border-b border-gray-200 bg-gray-50">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex flex-col items-center justify-center gap-1 py-2.5 text-xs font-medium transition-colors relative ${
                isActive
                  ? "text-primary bg-white"
                  : "text-gray-500 hover:text-gray-800 hover:bg-gray-100"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {isActive && (
                <span className="absolute bottom-0 left-2 right-2 h-0.5 bg-primary rounded-t-full" />
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex-1 overflow-y-auto p-4 max-h-[440px] space-y-3">
        {activeTab !== "qa" && activeTab !== "networking" && (
          <MatchScore vault={data} />
        )}
        {/* Strict domain isolation: the Jobs tab uses a Jobs-only Paste
            Resume + Edit & Review flow. Other tabs keep the generic PDF
            DocumentParser, scoped to their own hint. */}
        {activeTab === "jobs" && (
          <ResumePaste
            currentJobs={data.jobs}
            onSave={(nextJobs) =>
              setData((prev) => ({ ...prev, jobs: nextJobs }))
            }
          />
        )}
        {activeTab !== "qa" &&
          activeTab !== "jobs" &&
          activeTab !== "networking" && (
            <DocumentParser
              currentData={data}
              onApply={(merged) => setData(merged)}
              defaultHint={activeTab}
            />
          )}
        {activeTab === "jobs" && (
          <>
            <JobsForm data={data.jobs} onChange={(field, value) => updateField("jobs", field, value)} />
            <DealbreakersCard />
          </>
        )}
        {activeTab === "rentals" && (
          <RentalsForm data={data.rentals} onChange={(field, value) => updateField("rentals", field, value)} />
        )}
        {activeTab === "startups" && (
          <StartupsForm data={data.startups} onChange={(field, value) => updateField("startups", field, value)} />
        )}
        {activeTab === "freelance" && (
          <FreelanceForm data={data.freelance} onChange={(field, value) => updateField("freelance", field, value)} />
        )}
        {activeTab === "qa" && <CustomQAEditor />}
        {activeTab === "networking" && <NetworkingPanel />}
      </div>

      <footer className="px-4 py-2 border-t border-gray-100 bg-gray-50 text-[11px] text-gray-400 text-center">
        Profile data stays in your browser. PDF imports use your Supabase AI parser.
      </footer>
      </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Networking Panel — surfaces the existing FIND_CONTACTS + DRAFT_OUTREACH
// background handlers from the popup. When the active tab is a company's
// job page we extract the company name + page title, hand them to the
// model to get a few likely LinkedIn contacts (with a `site:linkedin.com/in`
// Google search URL as the verifiable backstop), then per-contact draft a
// short referral DM via the new "referral" intent on DRAFT_OUTREACH.
//
// Privacy note: the popup is user-initiated, so we don't go through the
// content script's privacy / dealbreaker / category gates here — the user
// explicitly opened the Networking tab and pressed "Find Contacts".
// ---------------------------------------------------------------------------

interface NetworkingContact {
  name: string;
  role: string;
  rationale: string;
}

interface PageContext {
  url: string;
  title: string;
  /** Best-effort company guess derived from `title` (split on `|` / ` - ` /
   *  ` at ` / ` @ `). User can override via the editable input. */
  companyGuess: string;
}

/** Heuristic: most ATS pages title themselves "Senior Engineer at Acme" or
 *  "Acme | Careers | Senior Engineer". We try the most reliable splits in
 *  order; the user can always edit the result before searching. */
function stripAtsSuffixes(s: string): string {
  return s.replace(/\b(careers?|jobs?|hiring|apply|job application)\b/gi, "").trim();
}

function guessCompanyFromTitle(title: string): string {
  const t = (title ?? "").trim();
  if (!t) return "";
  // "Role at Company" / "Role @ Company"
  const atMatch = /\s(?:at|@)\s+(.+?)(?:\s*[|·\-—]|$)/i.exec(t);
  if (atMatch?.[1]) return stripAtsSuffixes(atMatch[1]).slice(0, 100);
  // "Company | Role" or "Company · Role" or "Company - Role"
  const parts = t.split(/\s*[|·]\s*|\s+[-–—]\s+/);
  if (parts.length >= 2) {
    // Prefer the shorter side as the company name — role descriptions tend
    // to be longer ("Senior Software Engineer, Frontend Platform").
    const a = parts[0].trim();
    const b = parts[parts.length - 1].trim();
    const candidate = a.length <= b.length ? a : b;
    return stripAtsSuffixes(candidate).slice(0, 100);
  }
  return t.slice(0, 100);
}

interface FindContactsResult {
  ok: boolean;
  contacts?: NetworkingContact[];
  searchUrl?: string;
  error?: string;
}

interface GenerateMessageResult {
  ok: boolean;
  text?: string;
  error?: string;
}

function NetworkingPanel() {
  const [page, setPage] = useState<PageContext | null>(null);
  const [company, setCompany] = useState("");
  const [contacts, setContacts] = useState<NetworkingContact[] | null>(null);
  const [searchUrl, setSearchUrl] = useState<string | null>(null);
  const [findError, setFindError] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  // Per-contact message state, keyed by index-prefixed `${i}::${name}::${role}`
  // so two contacts the model emits with identical name+role (rare but it
  // happens — Anthropic occasionally repeats) don't collapse into one row
  // with shared state.
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [draftingKey, setDraftingKey] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<Record<string, string>>({});
  // Monotonic search-session id. Each Find-Contacts press bumps this; any
  // in-flight DRAFT_OUTREACH or FIND_CONTACTS response from an older
  // session is discarded so a slow draft from the previous company can't
  // overwrite messages on the new company's contact list.
  const sessionRef = useRef(0);

  // Read the active tab's URL + title once on mount. We deliberately use
  // chrome.tabs.query rather than executeScript — a title is enough to
  // seed the company guess, and it works on chrome:// / Web Store pages
  // where executeScript would throw.
  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.tabs?.query) return;
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
      const tab = tabs[0];
      const url = tab?.url ?? "";
      const title = tab?.title ?? "";
      const companyGuess = guessCompanyFromTitle(title);
      setPage({ url, title, companyGuess });
      setCompany(companyGuess);
    });
  }, []);

  function contactKey(c: NetworkingContact, index: number): string {
    return `${index}::${c.name}::${c.role}`;
  }

  async function handleFindContacts(): Promise<void> {
    const orgHint = company.trim();
    if (!orgHint) {
      setFindError("Enter a company name to search for contacts.");
      return;
    }
    // Bump the session id BEFORE clearing state — any in-flight draft
    // response will check sessionRef.current and short-circuit.
    sessionRef.current += 1;
    const session = sessionRef.current;
    setFinding(true);
    setFindError(null);
    setContacts(null);
    setSearchUrl(null);
    setMessages({});
    setDraftError({});
    setDraftingKey(null);
    try {
      const result = await new Promise<FindContactsResult>((resolve) => {
        chrome.runtime.sendMessage(
          {
            type: "FIND_CONTACTS",
            orgHint,
            pageUrl: page?.url ?? "",
            pageTitle: page?.title ?? "",
            domainType: "Job",
          },
          (resp: FindContactsResult | undefined) => {
            // chrome.runtime.lastError fires when the background SW is
            // gone; surface it as an error rather than a silent hang.
            const lastErr = chrome.runtime.lastError?.message;
            if (lastErr) {
              resolve({ ok: false, error: lastErr });
              return;
            }
            resolve(resp ?? { ok: false, error: "No response from background." });
          },
        );
      });
      // Discard if a newer Find-Contacts press has superseded this one.
      if (sessionRef.current !== session) return;
      if (result.searchUrl) setSearchUrl(result.searchUrl);
      if (result.ok && result.contacts) {
        setContacts(result.contacts);
      } else {
        setFindError(result.error ?? "Couldn't find contacts.");
      }
    } catch (err) {
      if (sessionRef.current !== session) return;
      setFindError(err instanceof Error ? err.message : String(err));
    } finally {
      if (sessionRef.current === session) setFinding(false);
    }
  }

  async function handleGenerateMessage(
    c: NetworkingContact,
    index: number,
  ): Promise<void> {
    const key = contactKey(c, index);
    // Snapshot the session id at request time so a draft kicked off
    // before the user pressed Find-Contacts again is dropped on arrival
    // (otherwise a slow Anthropic call could overwrite a fresh row).
    const session = sessionRef.current;
    setDraftingKey(key);
    setDraftError((prev) => {
      const { [key]: _omit, ...rest } = prev;
      return rest;
    });
    try {
      const result = await new Promise<GenerateMessageResult>((resolve) => {
        chrome.runtime.sendMessage(
          {
            type: "DRAFT_OUTREACH",
            contactName: c.name,
            contactRole: c.role,
            orgHint: company.trim(),
            pageUrl: page?.url ?? "",
            pageTitle: page?.title ?? "",
            domainType: "Job",
            intent: "referral",
          },
          (resp: GenerateMessageResult | undefined) => {
            const lastErr = chrome.runtime.lastError?.message;
            if (lastErr) {
              resolve({ ok: false, error: lastErr });
              return;
            }
            resolve(resp ?? { ok: false, error: "No response from background." });
          },
        );
      });
      if (sessionRef.current !== session) return;
      if (result.ok && result.text) {
        setMessages((prev) => ({ ...prev, [key]: result.text! }));
      } else {
        setDraftError((prev) => ({
          ...prev,
          [key]: result.error ?? "Couldn't generate message.",
        }));
      }
    } catch (err) {
      if (sessionRef.current !== session) return;
      setDraftError((prev) => ({
        ...prev,
        [key]: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      if (sessionRef.current === session && draftingKey === key) {
        setDraftingKey(null);
      } else if (sessionRef.current === session) {
        // Another contact's draft replaced ours as the active one;
        // don't blow that away. Just clear ours if we're still it.
        setDraftingKey((curr) => (curr === key ? null : curr));
      }
    }
  }

  async function handleCopy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      showToast({ kind: "success", title: "Copied to clipboard" });
    } catch {
      showToast({
        kind: "error",
        title: "Couldn't copy",
        description: "Select and copy the message manually.",
      });
    }
  }

  function buildContactSearchUrl(c: NetworkingContact): string {
    // Mirror the background's audience query but pin the named person so
    // the user lands on the right LinkedIn profile (or close to it).
    const q = `"${c.name}" "${company.trim()}" site:linkedin.com/in`;
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }

  function openExternal(url: string): void {
    if (typeof chrome !== "undefined" && chrome.tabs?.create) {
      chrome.tabs.create({ url });
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="space-y-3">
      <div className="rounded-md border border-gray-200 bg-gray-50 p-3 space-y-2">
        <label className="block text-[11px] font-semibold text-gray-700 uppercase tracking-wide">
          Company on this tab
        </label>
        <input
          type="text"
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          placeholder="e.g. Acme Corp"
          className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-transparent bg-white"
        />
        {page?.title && (
          <p className="text-[11px] text-gray-500 truncate" title={page.title}>
            From tab: {page.title}
          </p>
        )}
        <button
          type="button"
          onClick={() => void handleFindContacts()}
          disabled={finding || !company.trim()}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-white bg-gradient-to-r from-cyan-500 to-blue-600 rounded-md hover:from-cyan-600 hover:to-blue-700 disabled:opacity-60 disabled:cursor-not-allowed transition"
        >
          {finding ? (
            <>
              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" className="opacity-25" />
                <path fill="currentColor" className="opacity-75" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
              Searching…
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              Find recruiters &amp; hiring managers
            </>
          )}
        </button>
        {findError && (
          <div className="text-[11px] text-red-600 bg-red-50 border border-red-100 rounded-md p-2 space-y-1">
            <p>{findError}</p>
            {searchUrl && (
              <button
                type="button"
                onClick={() => openExternal(searchUrl)}
                className="text-cyan-700 underline hover:text-cyan-800"
              >
                Search LinkedIn manually →
              </button>
            )}
          </div>
        )}
      </div>

      {contacts && contacts.length === 0 && (
        <p className="text-xs text-gray-500 text-center py-4">
          No contacts found. Try adjusting the company name.
        </p>
      )}

      {contacts && contacts.length > 0 && (
        <div className="space-y-2">
          {contacts.map((c, i) => {
            const key = contactKey(c, i);
            const message = messages[key];
            const error = draftError[key];
            const drafting = draftingKey === key;
            const linkedInUrl = buildContactSearchUrl(c);
            return (
              <div
                key={key}
                className="rounded-md border border-gray-200 bg-white p-3 space-y-2"
              >
                <div>
                  <p className="text-sm font-semibold text-gray-900 leading-tight">
                    {c.name}
                  </p>
                  <p className="text-[11px] text-gray-600 mt-0.5">{c.role}</p>
                  {c.rationale && (
                    <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                      {c.rationale}
                    </p>
                  )}
                </div>
                {!message && (
                  <button
                    type="button"
                    onClick={() => void handleGenerateMessage(c, i)}
                    disabled={drafting}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-cyan-700 bg-cyan-50 border border-cyan-200 rounded-md hover:bg-cyan-100 disabled:opacity-60 disabled:cursor-not-allowed transition"
                  >
                    {drafting ? (
                      <>
                        <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
                          <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" className="opacity-25" />
                          <path fill="currentColor" className="opacity-75" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                        </svg>
                        Drafting…
                      </>
                    ) : (
                      <>
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                        </svg>
                        Generate referral request
                      </>
                    )}
                  </button>
                )}
                {error && (
                  <p className="text-[11px] text-red-600 bg-red-50 border border-red-100 rounded-md p-2">
                    {error}
                  </p>
                )}
                {message && (
                  <>
                    <textarea
                      value={message}
                      onChange={(e) =>
                        setMessages((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      rows={5}
                      className="w-full px-2.5 py-2 text-xs leading-relaxed border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-transparent resize-none"
                    />
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopy(message)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-xs font-medium text-gray-700 bg-gray-100 border border-gray-200 rounded-md hover:bg-gray-200 transition"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                        Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => openExternal(linkedInUrl)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-xs font-medium text-white bg-[#0a66c2] rounded-md hover:bg-[#0855a5] transition"
                      >
                        <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.063 2.063 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
                        </svg>
                        Open LinkedIn
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGenerateMessage(c, i)}
                        disabled={drafting}
                        title="Regenerate"
                        aria-label="Regenerate message"
                        className="inline-flex items-center justify-center w-8 px-1.5 py-1.5 text-xs text-gray-600 bg-gray-100 border border-gray-200 rounded-md hover:bg-gray-200 disabled:opacity-60 disabled:cursor-not-allowed transition"
                      >
                        <svg className={`w-3.5 h-3.5 ${drafting ? "animate-spin" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
          {searchUrl && (
            <button
              type="button"
              onClick={() => openExternal(searchUrl)}
              className="w-full text-[11px] text-cyan-700 hover:text-cyan-800 underline py-1"
            >
              Open broader LinkedIn search →
            </button>
          )}
        </div>
      )}

      {!contacts && !findError && (
        <p className="text-[11px] text-gray-500 text-center px-4 leading-relaxed">
          Find recruiters and hiring managers at this company, then generate a
          short referral request you can paste into LinkedIn.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mass Submit Queue — paste many URLs, ship them to the cloud worker, watch
// status. The worker fills + submits each form server-side. Server-side
// auto-submission is intentionally aggressive; the disclaimer below makes
// the trade-offs explicit so users opt in with full information.
// ---------------------------------------------------------------------------

interface MassSubmitPanelProps {
  vault: VaultData;
  vaultId: string;
  onClose: () => void;
}

const BACKEND_URL_KEY = "mass_submit_backend_url";
const BACKEND_TOKEN_KEY = "mass_submit_backend_token";
const OPENAI_KEY_STORAGE = "openai_api_key";

interface MassSubmitJobUrl {
  url: string;
  status: "queued" | "running" | "succeeded" | "failed";
  filledFields?: number;
  submitted?: boolean;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

interface MassSubmitJob {
  id: string;
  vaultId: string;
  createdAt: string;
  status: "queued" | "running" | "succeeded" | "failed";
  urls: MassSubmitJobUrl[];
}

function MassSubmitPanel({ vault, vaultId, onClose }: MassSubmitPanelProps) {
  const [backendUrl, setBackendUrl] = useState("");
  const [savedBackendUrl, setSavedBackendUrl] = useState("");
  const [backendToken, setBackendToken] = useState("");
  const [savedBackendToken, setSavedBackendToken] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [urlsText, setUrlsText] = useState("");
  const [jobs, setJobs] = useState<MassSubmitJob[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return;
    chrome.storage.local.get(
      [BACKEND_URL_KEY, BACKEND_TOKEN_KEY, OPENAI_KEY_STORAGE],
      (s) => {
        const u = (s[BACKEND_URL_KEY] as string | undefined) ?? "";
        const tk = (s[BACKEND_TOKEN_KEY] as string | undefined) ?? "";
        setBackendUrl(u);
        setSavedBackendUrl(u);
        setBackendToken(tk);
        setSavedBackendToken(tk);
        setOpenaiKey((s[OPENAI_KEY_STORAGE] as string | undefined) ?? "");
      },
    );
  }, []);

  function authHeaders(): Record<string, string> {
    return savedBackendToken
      ? { Authorization: `Bearer ${savedBackendToken}` }
      : {};
  }

  // Poll for status updates whenever we have a backend URL + at least one
  // active job. Stops polling once everything is settled.
  useEffect(() => {
    if (!savedBackendUrl || !vaultId) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const res = await fetch(
          `${savedBackendUrl.replace(/\/+$/, "")}/api/mass-submit?vaultId=${encodeURIComponent(vaultId)}`,
          { headers: authHeaders() },
        );
        if (!res.ok) return;
        const data = (await res.json()) as { jobs?: MassSubmitJob[] };
        if (!cancelled && Array.isArray(data.jobs)) setJobs(data.jobs);
      } catch {
        // Silent — backend may be offline; user-initiated actions surface errors.
      }
    };
    void refresh();
    const t = setInterval(refresh, 3000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
    // savedBackendToken intentionally included so polling restarts when token changes.
  }, [savedBackendUrl, savedBackendToken, vaultId]);

  const trimmedBackend = backendUrl.trim().replace(/\/+$/, "");

  function backendValid(u: string): boolean {
    try {
      const parsed = new URL(u);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }

  async function handleSaveBackend() {
    setError(null);
    setInfo(null);
    if (trimmedBackend && !backendValid(trimmedBackend)) {
      setError("Backend URL must be a valid http:// or https:// URL.");
      return;
    }
    const trimmedToken = backendToken.trim();
    await new Promise<void>((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage?.local) {
        resolve();
        return;
      }
      const updates: Record<string, string> = {};
      const removes: string[] = [];
      if (trimmedBackend.length === 0) removes.push(BACKEND_URL_KEY);
      else updates[BACKEND_URL_KEY] = trimmedBackend;
      if (trimmedToken.length === 0) removes.push(BACKEND_TOKEN_KEY);
      else updates[BACKEND_TOKEN_KEY] = trimmedToken;
      const finish = () =>
        removes.length > 0
          ? chrome.storage.local.remove(removes, () => resolve())
          : resolve();
      if (Object.keys(updates).length > 0) {
        chrome.storage.local.set(updates, finish);
      } else {
        finish();
      }
    });
    setSavedBackendUrl(trimmedBackend);
    setSavedBackendToken(trimmedToken);
    setInfo(
      trimmedBackend.length === 0
        ? "Backend URL cleared."
        : "Backend URL saved.",
    );
  }

  async function handleSubmit() {
    setError(null);
    setInfo(null);
    if (!savedBackendUrl) {
      setError("Save a backend URL first.");
      return;
    }
    if (!vaultId) {
      setError("No active persona to attach to this batch.");
      return;
    }
    const urls = urlsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      setError("Paste one URL per line.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(
        `${savedBackendUrl.replace(/\/+$/, "")}/api/mass-submit`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders(),
          },
          body: JSON.stringify({
            urls,
            vaultId,
            vault,
            openaiKey: openaiKey || undefined,
          }),
        },
      );
      const data = (await res.json()) as {
        job?: MassSubmitJob;
        error?: string;
      };
      if (!res.ok || !data.job) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      setUrlsText("");
      setInfo(`Queued ${data.job.urls.length} URL(s).`);
      setJobs((prev) => [data.job!, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-4 max-h-[520px]">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-800">
          Mass Submit Queue
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="text-[11px] text-slate-500 hover:text-slate-800 px-2 py-1 rounded hover:bg-slate-100"
        >
          ← Back
        </button>
      </div>

      <div className="text-[11px] leading-relaxed bg-amber-50 border border-amber-200 text-amber-900 rounded-md px-3 py-2">
        <strong>Heads up:</strong> the cloud worker fills{" "}
        <em>and clicks submit</em> on each page. Captchas, MFA, and most
        applicant-tracking systems will still block automation, and many
        portals prohibit it in their terms. Use only on endpoints you own or
        have permission to automate.
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
          Backend URL
        </label>
        <div className="flex gap-2">
          <input
            type="url"
            value={backendUrl}
            onChange={(e) => setBackendUrl(e.target.value)}
            placeholder="https://your-api.replit.app"
            className="flex-1 min-w-0 px-2 py-1.5 rounded border border-slate-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <button
            type="button"
            onClick={handleSaveBackend}
            disabled={
              trimmedBackend === savedBackendUrl &&
              backendToken.trim() === savedBackendToken
            }
            className="px-3 py-1.5 rounded bg-slate-800 text-white text-xs font-medium disabled:opacity-40 hover:bg-slate-900 transition"
          >
            Save
          </button>
        </div>
        <input
          type="password"
          value={backendToken}
          onChange={(e) => setBackendToken(e.target.value)}
          placeholder="Bearer token (matches MASS_SUBMIT_TOKEN on backend)"
          autoComplete="off"
          spellCheck={false}
          className="w-full mt-1.5 px-2 py-1.5 rounded border border-slate-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary"
        />
        <p className="text-[10px] text-slate-500">
          Points at the API server that runs the Puppeteer worker. The active
          persona's vault data and your OpenAI key (if configured) ride along
          with each batch. Set <code>MASS_SUBMIT_TOKEN</code> on the backend
          and paste the same value above to gate the API.
        </p>
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
          URLs (one per line, max 20)
        </label>
        <textarea
          value={urlsText}
          onChange={(e) => setUrlsText(e.target.value)}
          rows={5}
          placeholder={"https://example.com/jobs/123/apply\nhttps://example.com/jobs/124/apply"}
          className="w-full px-2 py-1.5 rounded border border-slate-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary"
        />
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting || !savedBackendUrl || !urlsText.trim()}
          className="w-full px-3 py-2 rounded bg-primary text-white text-xs font-semibold hover:brightness-110 disabled:opacity-40 transition"
        >
          {submitting ? "Queuing…" : "Send to cloud worker"}
        </button>
      </div>

      {error && (
        <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1.5">
          {error}
        </div>
      )}
      {info && !error && (
        <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1.5">
          {info}
        </div>
      )}

      <div className="space-y-2">
        <h3 className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
          Recent batches
        </h3>
        {jobs.length === 0 && (
          <p className="text-[11px] text-slate-400 italic">
            No jobs yet for this persona.
          </p>
        )}
        {jobs.map((job) => (
          <MassSubmitJobCard key={job.id} job={job} />
        ))}
      </div>
    </div>
  );
}

function MassSubmitJobCard({ job }: { job: MassSubmitJob }) {
  const [open, setOpen] = useState(false);
  const counts = useMemo(() => {
    const c = { ok: 0, fail: 0, run: 0, queue: 0 };
    for (const u of job.urls) {
      if (u.status === "succeeded") c.ok++;
      else if (u.status === "failed") c.fail++;
      else if (u.status === "running") c.run++;
      else c.queue++;
    }
    return c;
  }, [job.urls]);

  const statusColor =
    job.status === "running"
      ? "text-primary bg-primary/10 border-primary/30"
      : job.status === "succeeded"
        ? "text-emerald-700 bg-emerald-50 border-emerald-200"
        : job.status === "failed"
          ? "text-rose-700 bg-rose-50 border-rose-200"
          : "text-slate-600 bg-slate-50 border-slate-200";

  return (
    <div className="rounded-md border border-slate-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-mono text-slate-500 truncate">
            {new Date(job.createdAt).toLocaleString()}
          </div>
          <div className="text-xs text-slate-700">
            {job.urls.length} URL{job.urls.length === 1 ? "" : "s"} ·{" "}
            <span className="text-emerald-700">{counts.ok} ok</span>
            {counts.fail > 0 && (
              <>
                {" · "}
                <span className="text-rose-700">{counts.fail} failed</span>
              </>
            )}
            {counts.run + counts.queue > 0 && (
              <>
                {" · "}
                <span className="text-primary">
                  {counts.run + counts.queue} pending
                </span>
              </>
            )}
          </div>
        </div>
        <span
          className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded border ${statusColor}`}
        >
          {job.status}
        </span>
      </button>
      {open && (
        <ul className="border-t border-slate-100 divide-y divide-slate-50">
          {job.urls.map((u, i) => (
            <li key={i} className="px-3 py-2 text-[11px]">
              <div className="font-mono text-slate-700 truncate" title={u.url}>
                {u.url}
              </div>
              <div className="mt-0.5 text-slate-500">
                <span className="font-medium">{u.status}</span>
                {typeof u.filledFields === "number" && (
                  <> · filled {u.filledFields} field(s)</>
                )}
                {u.submitted && <> · submitted ✓</>}
                {u.error && (
                  <span className="text-rose-600"> · {u.error}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface PersonaSwitcherProps {
  state: PersonaState | null;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: () => void;
  onDelete: () => void;
}

function PersonaSwitcher({
  state,
  onSelect,
  onAdd,
  onRename,
  onDelete,
}: PersonaSwitcherProps) {
  if (!state) {
    return (
      <div className="px-4 py-2 border-b border-gray-200 bg-white text-[11px] text-gray-400">
        Loading personas…
      </div>
    );
  }
  const canDelete = state.personas.length > 1;
  return (
    <div className="px-4 py-2 border-b border-gray-200 bg-white flex items-center gap-1.5">
      <label
        htmlFor="uv-persona-select"
        className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider"
      >
        Persona
      </label>
      <select
        id="uv-persona-select"
        value={state.activePersonaId}
        onChange={(e) => onSelect(e.target.value)}
        className="flex-1 min-w-0 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs font-medium text-gray-800 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
        title="Switch active persona"
      >
        {state.personas.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <PersonaIconButton onClick={onAdd} title="Add persona">
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
        </svg>
      </PersonaIconButton>
      <PersonaIconButton onClick={onRename} title="Rename persona">
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
        </svg>
      </PersonaIconButton>
      <PersonaIconButton
        onClick={canDelete ? onDelete : undefined}
        title={canDelete ? "Delete persona" : "Cannot delete the last persona"}
        disabled={!canDelete}
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M1 7h22M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3" />
        </svg>
      </PersonaIconButton>
    </div>
  );
}

function PersonaIconButton({
  children,
  title,
  onClick,
  disabled,
}: {
  children: ReactNode;
  title: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center justify-center w-7 h-7 rounded-md text-gray-500 hover:text-primary hover:bg-primary/10 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-gray-500 transition-colors"
    >
      {children}
    </button>
  );
}

function SaveStatusBadge({ status }: { status: "idle" | "saving" | "saved" }) {
  if (status === "idle") {
    return <span className="text-cyan-100 text-[11px] font-medium">Vault</span>;
  }
  if (status === "saving") {
    return (
      <span className="flex items-center gap-1 text-cyan-100 text-[11px] font-medium">
        <span className="w-1.5 h-1.5 rounded-full bg-cyan-200 animate-pulse" />
        Saving
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 text-emerald-200 text-[11px] font-medium">
      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={3}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
      </svg>
      Saved
    </span>
  );
}

interface FieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  prefix?: string;
}

function Field({ label, name, value, onChange, placeholder, type = "text", prefix }: FieldProps) {
  return (
    <div>
      <label htmlFor={name} className="block text-xs font-medium text-gray-600 mb-1">
        {label}
      </label>
      <div className="relative">
        {prefix && (
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm pointer-events-none">
            {prefix}
          </span>
        )}
        <input
          id={name}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`w-full rounded-md border border-gray-200 bg-white py-2 pr-3 text-sm placeholder:text-gray-300 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-shadow ${
            prefix ? "pl-7" : "pl-3"
          }`}
        />
      </div>
    </div>
  );
}

interface SelectFieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}

function SelectField({ label, name, value, onChange, options }: SelectFieldProps) {
  return (
    <div>
      <label htmlFor={name} className="block text-xs font-medium text-gray-600 mb-1">
        {label}
      </label>
      <select
        id={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
      >
        <option value="">Select…</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface TextareaFieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
}

function TextareaField({ label, name, value, onChange, placeholder, rows = 2 }: TextareaFieldProps) {
  return (
    <div>
      <label htmlFor={name} className="block text-xs font-medium text-gray-600 mb-1">
        {label}
      </label>
      <textarea
        id={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        className="w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-sm placeholder:text-gray-300 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent resize-none"
      />
    </div>
  );
}

function JobsForm({
  data,
  onChange,
}: {
  data: JobsData;
  onChange: <K extends keyof JobsData>(field: K, value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <SectionTitle>Identity</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Full Name" name="jobs-fullName" value={data.fullName} onChange={(v) => onChange("fullName", v)} placeholder="Jane Doe" />
        <Field label="Email" name="jobs-email" type="email" value={data.email} onChange={(v) => onChange("email", v)} placeholder="jane@example.com" />
      </div>

      <SectionTitle>Application Materials</SectionTitle>
      <Field label="Resume Link" name="jobs-resumeLink" type="url" value={data.resumeLink} onChange={(v) => onChange("resumeLink", v)} placeholder="https://drive.google.com/…" />
      <div className="grid grid-cols-2 gap-2">
        <Field label="LinkedIn URL" name="jobs-linkedinUrl" type="url" value={data.linkedinUrl} onChange={(v) => onChange("linkedinUrl", v)} placeholder="linkedin.com/in/…" />
        <Field label="Portfolio URL" name="jobs-portfolioUrl" type="url" value={data.portfolioUrl} onChange={(v) => onChange("portfolioUrl", v)} placeholder="yourportfolio.com" />
      </div>

      <SectionTitle>Preferences</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Target Salary" name="jobs-targetSalary" prefix="$" value={data.targetSalary} onChange={(v) => onChange("targetSalary", v)} placeholder="120,000" />
        <Field label="Years of Experience" name="jobs-yearsExperience" type="number" value={data.yearsExperience} onChange={(v) => onChange("yearsExperience", v)} placeholder="5" />
      </div>
      <Field label="Preferred Locations" name="jobs-preferredLocations" value={data.preferredLocations} onChange={(v) => onChange("preferredLocations", v)} placeholder="Remote, NYC, SF" />
      <TextareaField label="Top Skills" name="jobs-skills" value={data.skills} onChange={(v) => onChange("skills", v)} placeholder="React, TypeScript, Node.js, PostgreSQL" rows={2} />
      <SelectField
        label="Work Authorization"
        name="jobs-workAuthorization"
        value={data.workAuthorization}
        onChange={(v) => onChange("workAuthorization", v)}
        options={[
          { value: "citizen", label: "Citizen" },
          { value: "permanent_resident", label: "Permanent Resident" },
          { value: "visa_required", label: "Requires Visa Sponsorship" },
          { value: "other", label: "Other" },
        ]}
      />
    </div>
  );
}

/**
 * Dealbreakers card — shown under the Jobs profile form. Stores its
 * own state in chrome.storage.local (separate key from the vault) so
 * the content script can read these prefs synchronously on every
 * page load without paying the cost of vault hydration.
 */
function DealbreakersCard() {
  const [prefs, setPrefs] = useState<Dealbreakers>(DEFAULT_DEALBREAKERS);
  const [loaded, setLoaded] = useState(false);
  const [salaryDraft, setSalaryDraft] = useState("");

  useEffect(() => {
    let alive = true;
    loadDealbreakers().then((next) => {
      if (!alive) return;
      setPrefs(next);
      setSalaryDraft(next.minSalary > 0 ? String(next.minSalary) : "");
      setLoaded(true);
    });
    const unwatch = watchDealbreakers((next) => {
      // Sync external changes (e.g. dashboard or another popup window).
      setPrefs(next);
      setSalaryDraft(next.minSalary > 0 ? String(next.minSalary) : "");
    });
    return () => {
      alive = false;
      unwatch();
    };
  }, []);

  // Debounced save: avoid hammering chrome.storage on every keystroke
  // and avoid the toast spamming on toggle clicks. 350ms matches the
  // vault save cadence elsewhere in this file.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!loaded) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void saveDealbreakers(prefs);
    }, 350);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [prefs, loaded]);

  function update<K extends keyof Dealbreakers>(
    key: K,
    value: Dealbreakers[K],
  ) {
    setPrefs((prev) => ({ ...prev, [key]: value }));
  }

  function commitSalary(raw: string) {
    const digits = raw.replace(/[^0-9]/g, "");
    setSalaryDraft(digits);
    const parsed = digits ? parseInt(digits, 10) : 0;
    update("minSalary", Number.isFinite(parsed) ? parsed : 0);
  }

  return (
    <div className="rounded-lg border border-primary/25 bg-primary/5 p-3 space-y-2.5">
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-primary/15 text-primary">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 9v4" /><path d="M12 17h.01" />
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
          </svg>
        </span>
        <div className="flex-1">
          <h3 className="text-[12px] font-semibold text-foreground leading-tight">
            Dealbreakers
          </h3>
          <p className="text-[11px] text-muted-foreground leading-tight">
            We'll warn you when a job doesn't meet these.
          </p>
        </div>
      </div>

      <DealbreakerToggle
        label="Minimum Salary"
        description="Block jobs whose listed comp falls below this floor."
        checked={prefs.minSalaryEnabled}
        onChange={(v) => update("minSalaryEnabled", v)}
      >
        <div className="flex items-center gap-1.5 mt-1.5">
          <span className="text-[11px] text-muted-foreground">$</span>
          <input
            type="text"
            inputMode="numeric"
            value={salaryDraft}
            onChange={(e) => commitSalary(e.target.value)}
            disabled={!prefs.minSalaryEnabled}
            placeholder="120000"
            className="flex-1 min-w-0 px-2 py-1 rounded border border-border bg-background text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
          />
          <span className="text-[10px] text-muted-foreground">/yr</span>
        </div>
      </DealbreakerToggle>

      <DealbreakerToggle
        label="Remote Only"
        description="Block jobs that require relocation or onsite work."
        checked={prefs.remoteOnly}
        onChange={(v) => update("remoteOnly", v)}
      />

      <DealbreakerToggle
        label="Sponsorship Required"
        description="Block jobs that don't sponsor visas."
        checked={prefs.sponsorshipRequired}
        onChange={(v) => update("sponsorshipRequired", v)}
      />
    </div>
  );
}

function DealbreakerToggle({
  label,
  description,
  checked,
  onChange,
  children,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div>
      <label className="flex items-start gap-2.5 cursor-pointer select-none">
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => onChange(!checked)}
          className={`mt-0.5 relative inline-flex h-4 w-7 flex-shrink-0 rounded-full border transition-colors ${
            checked
              ? "bg-primary border-primary uv-glow"
              : "bg-background border-border"
          }`}
        >
          <span
            className={`absolute top-[1px] h-2.5 w-2.5 rounded-full bg-white transition-all ${
              checked ? "left-[13px]" : "left-[1px]"
            }`}
          />
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-[12px] font-medium text-foreground leading-tight">
            {label}
          </div>
          <div className="text-[10.5px] text-muted-foreground leading-snug">
            {description}
          </div>
        </div>
      </label>
      {children}
    </div>
  );
}

function RentalsForm({
  data,
  onChange,
}: {
  data: RentalsData;
  onChange: <K extends keyof RentalsData>(field: K, value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <SectionTitle>Identity</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Full Name" name="rentals-fullName" value={data.fullName} onChange={(v) => onChange("fullName", v)} placeholder="Jane Doe" />
        <Field label="Phone" name="rentals-phone" type="tel" value={data.phone} onChange={(v) => onChange("phone", v)} placeholder="(555) 123-4567" />
      </div>
      <Field label="Email" name="rentals-email" type="email" value={data.email} onChange={(v) => onChange("email", v)} placeholder="jane@example.com" />

      <SectionTitle>Financial</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Annual Income" name="rentals-annualIncome" prefix="$" value={data.annualIncome} onChange={(v) => onChange("annualIncome", v)} placeholder="85,000" />
        <Field label="Credit Score" name="rentals-creditScore" type="number" value={data.creditScore} onChange={(v) => onChange("creditScore", v)} placeholder="720" />
      </div>

      <SectionTitle>Employment</SectionTitle>
      <SelectField
        label="Employment Status"
        name="rentals-employmentStatus"
        value={data.employmentStatus}
        onChange={(v) => onChange("employmentStatus", v)}
        options={[
          { value: "full_time", label: "Full-time" },
          { value: "part_time", label: "Part-time" },
          { value: "self_employed", label: "Self-employed" },
          { value: "contract", label: "Contract" },
          { value: "student", label: "Student" },
          { value: "retired", label: "Retired" },
        ]}
      />
      <Field label="Current Employer" name="rentals-currentEmployer" value={data.currentEmployer} onChange={(v) => onChange("currentEmployer", v)} placeholder="Acme Corp" />

      <SectionTitle>Move-in Details</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Move-in Date" name="rentals-moveInDate" type="date" value={data.moveInDate} onChange={(v) => onChange("moveInDate", v)} />
        <Field label="Preferred City" name="rentals-preferredCity" value={data.preferredCity} onChange={(v) => onChange("preferredCity", v)} placeholder="Brooklyn, NY" />
      </div>
      <SelectField
        label="Pets?"
        name="rentals-hasPets"
        value={data.hasPets}
        onChange={(v) => onChange("hasPets", v)}
        options={[
          { value: "no", label: "No pets" },
          { value: "yes", label: "Yes" },
        ]}
      />
      {data.hasPets === "yes" && (
        <Field label="Pet Details" name="rentals-petDetails" value={data.petDetails} onChange={(v) => onChange("petDetails", v)} placeholder="1 cat, 12 lbs" />
      )}
    </div>
  );
}

function StartupsForm({
  data,
  onChange,
}: {
  data: StartupsData;
  onChange: <K extends keyof StartupsData>(field: K, value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <SectionTitle>Founder</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Founder Name" name="startups-founderName" value={data.founderName} onChange={(v) => onChange("founderName", v)} placeholder="Alex Founder" />
        <Field label="Email" name="startups-email" type="email" value={data.email} onChange={(v) => onChange("email", v)} placeholder="alex@startup.com" />
      </div>

      <SectionTitle>Company</SectionTitle>
      <Field label="Company Name" name="startups-companyName" value={data.companyName} onChange={(v) => onChange("companyName", v)} placeholder="Acme AI" />
      <TextareaField label="One-liner" name="startups-oneLiner" value={data.oneLiner} onChange={(v) => onChange("oneLiner", v)} placeholder="We help X do Y by Z." rows={2} />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Industry" name="startups-industry" value={data.industry} onChange={(v) => onChange("industry", v)} placeholder="DevTools" />
        <SelectField
          label="Stage"
          name="startups-stage"
          value={data.stage}
          onChange={(v) => onChange("stage", v)}
          options={[
            { value: "pre_seed", label: "Pre-seed" },
            { value: "seed", label: "Seed" },
            { value: "series_a", label: "Series A" },
            { value: "series_b", label: "Series B" },
            { value: "growth", label: "Growth" },
            { value: "bootstrapped", label: "Bootstrapped" },
          ]}
        />
      </div>

      <SectionTitle>Traction</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="MRR" name="startups-mrr" prefix="$" value={data.mrr} onChange={(v) => onChange("mrr", v)} placeholder="12,500" />
        <Field label="ARR" name="startups-arr" prefix="$" value={data.arr} onChange={(v) => onChange("arr", v)} placeholder="150,000" />
      </div>
      <Field label="Team Size" name="startups-teamSize" type="number" value={data.teamSize} onChange={(v) => onChange("teamSize", v)} placeholder="4" />

      <SectionTitle>Links</SectionTitle>
      <Field label="Pitch Deck URL" name="startups-pitchDeckUrl" type="url" value={data.pitchDeckUrl} onChange={(v) => onChange("pitchDeckUrl", v)} placeholder="https://docsend.com/…" />
      <Field label="Website URL" name="startups-websiteUrl" type="url" value={data.websiteUrl} onChange={(v) => onChange("websiteUrl", v)} placeholder="https://acme.ai" />
    </div>
  );
}

function FreelanceForm({
  data,
  onChange,
}: {
  data: FreelanceData;
  onChange: <K extends keyof FreelanceData>(field: K, value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <SectionTitle>Identity</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Full Name" name="freelance-fullName" value={data.fullName} onChange={(v) => onChange("fullName", v)} placeholder="Jane Doe" />
        <Field label="Email" name="freelance-email" type="email" value={data.email} onChange={(v) => onChange("email", v)} placeholder="jane@example.com" />
      </div>

      <SectionTitle>Service</SectionTitle>
      <Field label="Primary Service" name="freelance-primaryService" value={data.primaryService} onChange={(v) => onChange("primaryService", v)} placeholder="Full-stack web development" />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Hourly Rate" name="freelance-hourlyRate" prefix="$" value={data.hourlyRate} onChange={(v) => onChange("hourlyRate", v)} placeholder="120" />
        <Field label="Hours / Week" name="freelance-weeklyAvailability" type="number" value={data.weeklyAvailability} onChange={(v) => onChange("weeklyAvailability", v)} placeholder="20" />
      </div>
      <Field label="Years of Experience" name="freelance-yearsExperience" type="number" value={data.yearsExperience} onChange={(v) => onChange("yearsExperience", v)} placeholder="6" />

      <SectionTitle>Discovery</SectionTitle>
      <Field label="Portfolio URL" name="freelance-portfolioUrl" type="url" value={data.portfolioUrl} onChange={(v) => onChange("portfolioUrl", v)} placeholder="https://janedoe.dev" />
      <TextareaField label="Preferred Project Types" name="freelance-preferredProjects" value={data.preferredProjects} onChange={(v) => onChange("preferredProjects", v)} placeholder="SaaS MVPs, design systems, marketing sites" rows={2} />
      <Field label="Timezone" name="freelance-timezone" value={data.timezone} onChange={(v) => onChange("timezone", v)} placeholder="UTC-5 (EST)" />
    </div>
  );
}

function CustomQAEditor() {
  const [pairs, setPairs] = useState<CustomQA[]>([]);
  const [loaded, setLoaded] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNextSave = useRef(false);

  useEffect(() => {
    loadCustomQA().then((stored) => {
      setPairs(stored);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    return watchCustomQA((next) => {
      skipNextSave.current = true;
      setPairs(next);
    });
  }, []);

  useEffect(() => {
    if (!loaded) return;
    if (skipNextSave.current) {
      skipNextSave.current = false;
      return;
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveCustomQA(pairs);
    }, 400);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [pairs, loaded]);

  function addPair() {
    setPairs((prev) => [
      ...prev,
      { id: makeQAId(), question: "", answer: "" },
    ]);
  }

  function updatePair(
    id: string,
    patch: Partial<Pick<CustomQA, "question" | "answer">>,
  ) {
    setPairs((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }

  function deletePair(id: string) {
    setPairs((prev) => prev.filter((p) => p.id !== id));
  }

  return (
    <div className="space-y-3">
      <div className="rounded-md bg-primary/10 border border-primary/25 p-3">
        <p className="text-[12px] text-primary font-semibold leading-snug">
          Custom answers for free-form questions
        </p>
        <p className="text-[11px] text-primary/80 leading-snug mt-0.5">
          When a form asks something not in your vault, we fuzzy-match the
          label against these saved questions and auto-fill your answer.
        </p>
      </div>

      {loaded && pairs.length === 0 && (
        <div className="text-center text-xs text-gray-400 py-6 border-2 border-dashed border-gray-200 rounded-md">
          No custom questions yet. Add one to get started.
        </div>
      )}

      <div className="space-y-2">
        {pairs.map((pair, idx) => (
          <div
            key={pair.id}
            className="rounded-md border border-gray-200 bg-white p-3 space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-gray-500 uppercase tracking-wide">
                #{idx + 1}
              </span>
              <button
                onClick={() => deletePair(pair.id)}
                className="text-[11px] text-rose-500 hover:text-rose-700 font-medium"
                aria-label="Delete question"
                type="button"
              >
                Delete
              </button>
            </div>
            <div>
              <label
                htmlFor={`qa-q-${pair.id}`}
                className="block text-[11px] font-medium text-gray-600 mb-1"
              >
                Question
              </label>
              <input
                id={`qa-q-${pair.id}`}
                type="text"
                value={pair.question}
                onChange={(e) =>
                  updatePair(pair.id, { question: e.target.value })
                }
                placeholder="e.g. Are you willing to relocate?"
                className="w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-xs placeholder:text-gray-300 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
              />
            </div>
            <div>
              <label
                htmlFor={`qa-a-${pair.id}`}
                className="block text-[11px] font-medium text-gray-600 mb-1"
              >
                Answer
              </label>
              <textarea
                id={`qa-a-${pair.id}`}
                value={pair.answer}
                onChange={(e) =>
                  updatePair(pair.id, { answer: e.target.value })
                }
                placeholder="e.g. Yes, to London or Dubai."
                rows={2}
                className="w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-xs placeholder:text-gray-300 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent resize-none"
              />
            </div>
          </div>
        ))}
      </div>

      <button
        onClick={addPair}
        type="button"
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-dashed border-primary/40 bg-primary/5 hover:bg-primary/10 text-primary text-xs font-medium py-2 transition-colors"
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
        </svg>
        Add question
      </button>
    </div>
  );
}

interface AnalyzeResponse {
  ok: boolean;
  scraped?: ScrapedPage;
  error?: string;
}

function requestPageScrape(): Promise<ScrapedPage> {
  return new Promise((resolve, reject) => {
    if (typeof chrome === "undefined" || !chrome.tabs?.query) {
      reject(new Error("Chrome APIs unavailable — open this in the extension."));
      return;
    }
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id) {
        reject(new Error("No active tab"));
        return;
      }
      try {
        chrome.tabs.sendMessage(
          tab.id,
          { type: "ANALYZE_PAGE" },
          (response: AnalyzeResponse | undefined) => {
            const lastError = chrome.runtime.lastError;
            if (lastError) {
              reject(
                new Error(
                  "Open a job, rental, or VC page and try again (no content script on this tab).",
                ),
              );
              return;
            }
            if (!response?.ok || !response.scraped) {
              reject(new Error(response?.error || "Failed to analyze page"));
              return;
            }
            resolve(response.scraped);
          },
        );
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}

function scoreColor(score: number): { ring: string; text: string; bg: string } {
  if (score >= 75) return { ring: "stroke-emerald-500", text: "text-emerald-600", bg: "bg-emerald-50" };
  if (score >= 50) return { ring: "stroke-amber-500", text: "text-amber-600", bg: "bg-amber-50" };
  return { ring: "stroke-rose-500", text: "text-rose-600", bg: "bg-rose-50" };
}

function categoryLabel(c: ScrapedPage["category"]): string {
  switch (c) {
    case "jobs": return "Job listing";
    case "rentals": return "Rental listing";
    case "startups": return "Investor / VC page";
    default: return "Page";
  }
}

function MatchScore({ vault }: { vault: VaultData }) {
  const [scraped, setScraped] = useState<ScrapedPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  async function analyze() {
    setLoading(true);
    setError(null);
    try {
      const result = await requestPageScrape();
      setScraped(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setScraped(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    analyze();
    // run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const match: MatchResult | null = useMemo(
    () => (scraped ? computeMatch(scraped, vault) : null),
    [scraped, vault],
  );

  const colors = match ? scoreColor(match.score) : scoreColor(0);
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const offset = match ? circumference * (1 - match.score / 100) : circumference;

  return (
    <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
      <div className="flex items-center gap-3 p-3">
        {loading ? (
          <div className="w-14 h-14 flex items-center justify-center">
            <span className="uv-spinner uv-spinner-lg" aria-label="Analyzing" />
          </div>
        ) : match ? (
          <div className={`relative w-14 h-14 rounded-full flex items-center justify-center ${colors.bg}`}>
            <svg width="56" height="56" viewBox="0 0 56 56" className="-rotate-90 absolute inset-0">
              <circle
                cx="28"
                cy="28"
                r={radius}
                fill="none"
                stroke="currentColor"
                className="text-gray-200"
                strokeWidth="4"
              />
              <circle
                cx="28"
                cy="28"
                r={radius}
                fill="none"
                strokeWidth="4"
                strokeLinecap="round"
                className={colors.ring}
                strokeDasharray={circumference}
                strokeDashoffset={offset}
                style={{ transition: "stroke-dashoffset 400ms ease" }}
              />
            </svg>
            <span className={`relative text-sm font-bold ${colors.text}`}>
              {match.score}
            </span>
          </div>
        ) : (
          <div className="w-14 h-14 rounded-full bg-gray-100 flex items-center justify-center text-gray-400 text-xs font-semibold">
            —
          </div>
        )}

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Match Score
            </h3>
            <button
              type="button"
              onClick={analyze}
              disabled={loading}
              className="text-[11px] font-medium text-primary hover:text-primary disabled:text-gray-300 disabled:cursor-not-allowed"
              title="Re-analyze the active page"
            >
              {loading ? "Analyzing…" : "Refresh"}
            </button>
          </div>
          {scraped ? (
            <p className="text-[12px] text-gray-700 truncate" title={scraped.title}>
              {categoryLabel(scraped.category)}
              {scraped.title ? ` · ${scraped.title}` : ""}
            </p>
          ) : (
            <p className="text-[12px] text-gray-400">
              {error || (loading ? "Reading the current page…" : "No data")}
            </p>
          )}
        </div>
      </div>

      {match && (match.matched.length + match.missingKeywords.length + match.redFlags.length > 0) && (
        <div className="border-t border-gray-100 px-3 py-2 space-y-2">
          {/* When the content script found a real Requirements / Description
              section we tell the user — it's the difference between
              "we matched against the actual requirements list" and
              "we matched against whatever text was on the page". */}
          {scraped?.requirementsText && (
            <p className="text-[10px] text-gray-400 leading-tight">
              Compared against the listing's Requirements / Description section.
            </p>
          )}
          {match.redFlags.length > 0 && (
            <SignalGroup
              variant="redFlag"
              title="Red flags"
              items={match.redFlags.map((s) => `${s.label}${s.detail ? ` — ${s.detail}` : ""}`)}
            />
          )}
          {match.missingKeywords.length > 0 && (
            <SignalGroup
              variant="red"
              title="Missing"
              items={match.missingKeywords
                .slice(0, expanded ? undefined : 6)
                .map((s) => s.label)}
              moreCount={
                !expanded && match.missingKeywords.length > 6
                  ? match.missingKeywords.length - 6
                  : 0
              }
              onShowMore={() => setExpanded(true)}
            />
          )}
          {match.matched.length > 0 && (
            <SignalGroup
              variant="green"
              title="Matched"
              items={match.matched
                .slice(0, expanded ? undefined : 6)
                .map((s) => s.label)}
              moreCount={
                !expanded && match.matched.length > 6
                  ? match.matched.length - 6
                  : 0
              }
              onShowMore={() => setExpanded(true)}
            />
          )}
        </div>
      )}

      {match && match.matched.length + match.missingKeywords.length + match.redFlags.length === 0 && !loading && (
        <div className="border-t border-gray-100 px-3 py-2 text-[11px] text-gray-400">
          Couldn't extract any structured requirements from this page.
        </div>
      )}
    </div>
  );
}

function SignalGroup({
  variant,
  title,
  items,
  moreCount = 0,
  onShowMore,
}: {
  // `red` is for missing keywords (listing wants it, vault doesn't have
  // it). `redFlag` is the stronger variant used for hard mismatches like
  // "salary below your target" or "doesn't sponsor visas" — semantically
  // a deal-breaker, not just a gap. `green` is for matched signals.
  variant: "red" | "redFlag" | "green";
  title: string;
  items: string[];
  moreCount?: number;
  onShowMore?: () => void;
}) {
  if (items.length === 0) return null;
  const styles = {
    red: { dot: "bg-rose-500", chip: "bg-rose-50 text-rose-700 border-rose-200" },
    redFlag: { dot: "bg-red-600", chip: "bg-red-100 text-red-800 border-red-300 font-semibold" },
    green: { dot: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  }[variant];
  return (
    <div>
      <div className="flex items-center gap-1.5 mb-1">
        <span className={`w-1.5 h-1.5 rounded-full ${styles.dot}`} />
        <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
          {title}
        </span>
      </div>
      <div className="flex flex-wrap gap-1">
        {items.map((item, i) => (
          <span
            key={i}
            className={`inline-flex items-center text-[11px] leading-tight px-1.5 py-0.5 rounded border ${styles.chip}`}
          >
            {item}
          </span>
        ))}
        {moreCount > 0 && (
          <button
            type="button"
            onClick={onShowMore}
            className="text-[11px] text-gray-500 hover:text-gray-700 underline"
          >
            +{moreCount} more
          </button>
        )}
      </div>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mt-1 first:mt-0">
      {children}
    </h2>
  );
}
