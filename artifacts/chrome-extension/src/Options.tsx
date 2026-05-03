import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_DATA,
  STORAGE_KEY,
  VAULT_SCHEMA_DESCRIPTION,
  VALID_TABS,
  mergeWithDefaults,
  type TabId,
  type VaultData,
} from "./lib/vault";
import {
  genPersonaId,
  getActivePersona,
  loadPersonaState,
  savePersonaState,
  updateActivePersonaData,
  type Persona,
  type PersonaState,
} from "./lib/personas";
import {
  DEFAULT_PRIVACY,
  SENSITIVE_CATEGORIES,
  SENSITIVE_DESCRIPTIONS,
  SENSITIVE_LABELS,
  loadPrivacySettings,
  normalizeDomain,
  parsePrivacy,
  savePrivacySettings,
  type PrivacySettings,
  type SensitiveCategory,
} from "./lib/privacy";

// Storage keys live alongside background.ts so providers stay in sync.
const OPENAI_KEY = "openai_api_key";
const ANTHROPIC_KEY = "anthropic_api_key";
const PROVIDER_KEY = "ai_provider";

type Provider = "openai" | "anthropic";

const TAB_LABELS: Record<TabId, string> = {
  jobs: "Jobs",
  rentals: "Rentals",
  startups: "Startups",
  freelance: "Freelance",
};

function maskKey(key: string): string {
  if (!key) return "";
  if (key.length <= 8) return "•".repeat(key.length);
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

function readChromeStorage(
  keys: string[],
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      resolve({});
      return;
    }
    chrome.storage.local.get(keys, (result) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message ?? "Storage read failed"));
        return;
      }
      resolve(result ?? {});
    });
  });
}

function writeChromeStorage(items: Record<string, unknown>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      resolve();
      return;
    }
    chrome.storage.local.set(items, () => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message ?? "Storage write failed"));
        return;
      }
      resolve();
    });
  });
}

function removeChromeStorage(keys: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      resolve();
      return;
    }
    chrome.storage.local.remove(keys, () => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message ?? "Storage remove failed"));
        return;
      }
      resolve();
    });
  });
}

/** Persist `data` as the *active* persona's vault. Goes through the persona
 *  layer so the canonical PERSONAS_KEY and the legacy STORAGE_KEY mirror
 *  stay in sync — without this, Options edits would silently desync from
 *  the persona list maintained by the popup. The save flow inside
 *  savePersonaState dual-writes both keys atomically via chrome.storage.
 *
 *  Re-loading the latest persona state right before the write avoids
 *  clobbering changes the popup may have made (e.g. renaming or adding
 *  another persona) since this Options page was opened. */
async function saveVaultStrict(data: VaultData): Promise<void> {
  const latest = await loadPersonaState();
  const next = updateActivePersonaData(latest, data);
  await savePersonaState(next);
}

async function loadActiveVault(): Promise<VaultData> {
  const state = await loadPersonaState();
  return getActivePersona(state).data;
}

export default function Options() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
      <div className="max-w-4xl mx-auto px-6 py-10 space-y-10">
        <header className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight">
            Universal Vault Settings
          </h1>
          <p className="text-sm text-slate-600">
            Manage your AI provider keys and the data the autofiller uses.
            Everything on this page is stored locally in your browser via{" "}
            <code className="bg-slate-200 px-1.5 py-0.5 rounded text-[12px]">
              chrome.storage.local
            </code>{" "}
            and never sent to our servers.
          </p>
        </header>

        <ApiKeysPanel />
        <VaultEditorPanel />
        <PrivacyPanel />
        <WebhooksPanel />
        <DataPortabilityPanel />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Webhooks panel — POST every recorded application to a user-supplied URL
// ---------------------------------------------------------------------------

const WEBHOOK_URL_KEY = "tracker_webhook_url";

function isValidWebhookUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === "https:") return true;
    if (
      u.protocol === "http:" &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function WebhooksPanel() {
  const [url, setUrl] = useState("");
  const [savedUrl, setSavedUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    readChromeStorage([WEBHOOK_URL_KEY])
      .then((stored) => {
        const v = (stored[WEBHOOK_URL_KEY] as string | undefined) ?? "";
        setUrl(v);
        setSavedUrl(v);
      })
      .finally(() => setLoading(false));
  }, []);

  const trimmed = url.trim();
  const dirty = trimmed !== savedUrl;
  const looksValid = trimmed.length === 0 || isValidWebhookUrl(trimmed);

  async function persistWebhook(value: string): Promise<void> {
    setError(null);
    setInfo(null);
    if (value.length > 0 && !isValidWebhookUrl(value)) {
      setError(
        "Webhook URL must start with https:// (http:// is allowed only for localhost).",
      );
      return;
    }
    setSaving(true);
    try {
      if (value.length === 0) {
        await removeChromeStorage([WEBHOOK_URL_KEY]);
      } else {
        await writeChromeStorage({ [WEBHOOK_URL_KEY]: value });
      }
      setSavedUrl(value);
      setUrl(value);
      setInfo(
        value.length === 0
          ? "Webhook removed."
          : "Webhook saved. New applications will be POSTed here.",
      );
    } catch (err) {
      setError(
        `Could not save: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSaving(false);
    }
  }

  function handleSave() {
    void persistWebhook(trimmed);
  }

  function handleRemove() {
    // Pass the empty string explicitly so we don't depend on React's
    // setUrl batching to be visible inside the next tick — the previous
    // setTimeout-based version closed over the old `trimmed` and could
    // re-save the URL it was trying to clear.
    void persistWebhook("");
  }

  async function handleTest() {
    setError(null);
    setInfo(null);
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
      setError("Extension messaging is unavailable in this context.");
      return;
    }
    setTesting(true);
    try {
      const response = await new Promise<{
        ok?: boolean;
        error?: string;
        status?: number;
      }>((resolve) => {
        chrome.runtime.sendMessage(
          { type: "TEST_WEBHOOK", url: trimmed || undefined },
          (resp) => {
            if (chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message });
              return;
            }
            resolve(resp ?? { ok: false, error: "No response." });
          },
        );
      });
      if (response.ok) {
        setInfo(
          `Test delivered successfully${
            response.status ? ` (HTTP ${response.status})` : ""
          }.`,
        );
      } else {
        setError(`Test failed: ${response.error ?? "unknown error"}`);
      }
    } finally {
      setTesting(false);
    }
  }

  return (
    <section className="bg-white rounded-2xl shadow-sm ring-1 ring-slate-200 p-6 space-y-5">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Webhooks</h2>
        <p className="text-sm text-slate-600">
          Mirror every recorded application to your own URL. Use this to feed
          your tracker into Notion, Airtable, Zapier, n8n, or any HTTP endpoint
          that accepts JSON. The webhook fires alongside the Supabase save —
          it is not a replacement, but a parallel sink, and it works even if
          Supabase isn't configured.
        </p>
      </div>

      <div className="space-y-2">
        <label
          htmlFor="webhook-url"
          className="text-sm font-medium text-slate-700"
        >
          Webhook URL
        </label>
        <input
          id="webhook-url"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://hooks.zapier.com/hooks/catch/..."
          autoComplete="off"
          spellCheck={false}
          className={`w-full px-3 py-2 rounded-lg border text-sm font-mono ${
            looksValid
              ? "border-slate-300 focus:border-slate-500"
              : "border-rose-400 focus:border-rose-500"
          } focus:outline-none focus:ring-2 focus:ring-slate-200`}
        />
        {!looksValid && (
          <p className="text-xs text-rose-700">
            URL must start with <code>https://</code> (or{" "}
            <code>http://localhost</code> for local testing).
          </p>
        )}
        <p className="text-xs text-slate-500">
          On every application submission we POST a JSON body with{" "}
          <code className="bg-slate-100 px-1 rounded">company</code>,{" "}
          <code className="bg-slate-100 px-1 rounded">url</code>,{" "}
          <code className="bg-slate-100 px-1 rounded">date</code>,{" "}
          <code className="bg-slate-100 px-1 rounded">domain</code>, plus{" "}
          <code className="bg-slate-100 px-1 rounded">pageTitle</code>,{" "}
          <code className="bg-slate-100 px-1 rounded">sourceHost</code>, and{" "}
          <code className="bg-slate-100 px-1 rounded">recordedAt</code>.
          Delivery is fire-and-forget with an 8-second timeout.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={loading || saving || !dirty || !looksValid}
          className="px-4 py-2 rounded-lg bg-slate-800 text-white text-sm font-medium hover:bg-slate-900 disabled:opacity-50 transition"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={handleTest}
          disabled={
            loading ||
            testing ||
            !looksValid ||
            (trimmed.length === 0 && savedUrl.length === 0)
          }
          className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
          title="Send a synthetic application payload to verify the endpoint"
        >
          {testing ? "Sending…" : "Send test ping"}
        </button>
        {savedUrl.length > 0 && (
          <button
            type="button"
            onClick={handleRemove}
            disabled={loading || saving}
            className="px-3 py-2 rounded-lg text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-50 transition"
          >
            Remove webhook
          </button>
        )}
      </div>

      {error && (
        <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
          {error}
        </div>
      )}
      {info && !error && (
        <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          {info}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Export / Import panel — full data portability
// ---------------------------------------------------------------------------

const EXPORT_FORMAT = "universal-vault-export";
const EXPORT_VERSION = 1;

interface VaultExportBundle {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  personas: PersonaState;
  privacy: PrivacySettings;
}

interface ImportResult {
  state: PersonaState;
  privacy: PrivacySettings | null;
  source: "bundle" | "personaState" | "vaultData";
  personaCount: number;
}

/** Defensive importer. Accepts THREE shapes:
 *
 *  1. Full export bundle (`{ format: "universal-vault-export", personas, privacy }`)
 *     — the canonical shape produced by Export.
 *  2. Bare PersonaState (`{ personas: [...], activePersonaId }`) — useful
 *     when the user hand-edits an export to e.g. drop a single persona.
 *  3. Bare VaultData (`{ jobs, rentals, startups, freelance }`) — the
 *     legacy single-vault shape and what the "Edit raw JSON" textarea
 *     produces. Wrapped into a single "Imported" persona.
 *
 *  Anything else is rejected with a precise error message so the user
 *  knows why the file didn't load. */
function parseImportFile(raw: unknown): ImportResult {
  if (!raw || typeof raw !== "object") {
    throw new Error("File is not a JSON object.");
  }
  const obj = raw as Record<string, unknown>;

  // Shape 1: full export bundle. Require an exact format match AND a
  // known version — silently accepting an unknown future version could
  // cause data loss when a v2 bundle is imported by a v1 importer that
  // doesn't understand new fields.
  if (obj.format === EXPORT_FORMAT) {
    if (obj.version !== EXPORT_VERSION) {
      throw new Error(
        `Unsupported export version ${
          typeof obj.version === "number" ? obj.version : "(missing)"
        }; this build expects version ${EXPORT_VERSION}.`,
      );
    }
    const personas = obj.personas;
    if (!personas || typeof personas !== "object") {
      throw new Error("Bundle missing a 'personas' object.");
    }
    const state = sanitizePersonaShape(personas);
    const privacy =
      obj.privacy !== undefined ? parsePrivacy(obj.privacy) : null;
    return {
      state,
      privacy,
      source: "bundle",
      personaCount: state.personas.length,
    };
  }

  // Shape 2: bare PersonaState.
  if (Array.isArray(obj.personas)) {
    const state = sanitizePersonaShape(obj);
    return {
      state,
      privacy: null,
      source: "personaState",
      personaCount: state.personas.length,
    };
  }

  // Shape 3: bare VaultData. Tightened so a random object that happens
  // to contain one tab key isn't silently accepted: forbid a `personas`
  // key (would have been caught above), require EVERY present tab key
  // to map to an object, and reject if no tab keys are present.
  if ("personas" in obj) {
    throw new Error(
      "Unrecognized file: has a 'personas' key but it isn't an array.",
    );
  }
  const presentTabs = VALID_TABS.filter((t) => t in obj);
  if (presentTabs.length > 0) {
    for (const t of presentTabs) {
      const v = obj[t];
      if (!v || typeof v !== "object" || Array.isArray(v)) {
        throw new Error(
          `Vault tab '${t}' must be an object of field → string values.`,
        );
      }
    }
    const data = mergeWithDefaults(obj as Partial<VaultData>);
    const now = Date.now();
    const persona: Persona = {
      id: genPersonaId(),
      name: "Imported",
      data,
      createdAt: now,
      updatedAt: now,
    };
    return {
      state: { personas: [persona], activePersonaId: persona.id },
      privacy: null,
      source: "vaultData",
      personaCount: 1,
    };
  }

  throw new Error(
    "Unrecognized file. Expected a Universal Vault export, a personas object, or a vault-data object.",
  );
}

/** Mirror of personas.ts's internal sanitizeState, scoped to the import
 *  path. Throws (rather than falling back to a Default persona) so the
 *  user gets a clear error when their file is malformed instead of a
 *  silent overwrite with empty data. */
function sanitizePersonaShape(raw: unknown): PersonaState {
  if (!raw || typeof raw !== "object") {
    throw new Error("Personas payload is not an object.");
  }
  const obj = raw as { personas?: unknown; activePersonaId?: unknown };
  if (!Array.isArray(obj.personas) || obj.personas.length === 0) {
    throw new Error("Personas payload has an empty 'personas' array.");
  }
  const personas: Persona[] = [];
  for (const p of obj.personas) {
    if (!p || typeof p !== "object") continue;
    const cand = p as Partial<Persona>;
    const id =
      typeof cand.id === "string" && cand.id ? cand.id : genPersonaId();
    const name =
      (typeof cand.name === "string" ? cand.name.trim() : "") || "Imported";
    const data = mergeWithDefaults(
      (cand.data as Partial<VaultData> | undefined) ?? null,
    );
    const now = Date.now();
    personas.push({
      id,
      name: name.slice(0, 60),
      data,
      createdAt: typeof cand.createdAt === "number" ? cand.createdAt : now,
      updatedAt: typeof cand.updatedAt === "number" ? cand.updatedAt : now,
    });
  }
  if (personas.length === 0) {
    throw new Error("No valid personas found in 'personas' array.");
  }
  // De-duplicate ids — if two personas share an id (hand-edited file)
  // re-issue ids on the duplicates so we don't crash the active-persona
  // lookup downstream.
  const seen = new Set<string>();
  for (const p of personas) {
    if (seen.has(p.id)) p.id = genPersonaId();
    seen.add(p.id);
  }
  const want =
    typeof obj.activePersonaId === "string" ? obj.activePersonaId : "";
  const activePersonaId = personas.some((p) => p.id === want)
    ? want
    : personas[0].id;
  return { personas, activePersonaId };
}

function triggerDownload(filename: string, json: string): void {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  // Defer cleanup so Firefox/Safari can complete the navigation.
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 0);
}

function DataPortabilityPanel() {
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<ImportResult | null>(null);
  const [pendingFileName, setPendingFileName] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function handleExport() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const [personas, privacy] = await Promise.all([
        loadPersonaState(),
        loadPrivacySettings(),
      ]);
      const bundle: VaultExportBundle = {
        format: EXPORT_FORMAT,
        version: EXPORT_VERSION,
        exportedAt: new Date().toISOString(),
        personas,
        privacy,
      };
      const stamp = new Date()
        .toISOString()
        .replace(/[:.]/g, "-")
        .replace(/T/, "_")
        .slice(0, 19);
      triggerDownload(
        `universal-vault-${stamp}.json`,
        JSON.stringify(bundle, null, 2),
      );
      setInfo(
        `Exported ${personas.personas.length} persona${
          personas.personas.length === 1 ? "" : "s"
        }.`,
      );
    } catch (err) {
      setError(
        `Export failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setBusy(false);
    }
  }

  function pickFile() {
    setError(null);
    setInfo(null);
    fileInputRef.current?.click();
  }

  function onFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    setInfo(null);
    setPendingImport(null);
    const file = e.target.files?.[0];
    // Reset the input so the user can re-pick the same file after a
    // failed parse — without this, change events don't refire.
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError("File is larger than 10 MB — refusing to load.");
      return;
    }
    const reader = new FileReader();
    reader.onerror = () =>
      setError("Could not read file — please try again.");
    reader.onload = () => {
      try {
        const text = String(reader.result ?? "");
        const json = JSON.parse(text) as unknown;
        const parsed = parseImportFile(json);
        setPendingImport(parsed);
        setPendingFileName(file.name);
      } catch (err) {
        setError(
          `Could not import: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    };
    reader.readAsText(file);
  }

  async function confirmImport() {
    if (!pendingImport) return;
    setBusy(true);
    setError(null);
    try {
      await savePersonaState(pendingImport.state);
      if (pendingImport.privacy) {
        await savePrivacySettings(pendingImport.privacy);
      }
      setInfo(
        `Imported ${pendingImport.personaCount} persona${
          pendingImport.personaCount === 1 ? "" : "s"
        } from ${pendingFileName}. Reloading…`,
      );
      setPendingImport(null);
      // Reload so every panel (vault editor, privacy, popup state) picks
      // up the new data from a clean mount. chrome.storage.onChanged
      // would propagate too, but a reload guarantees no stale React
      // state survives the overwrite.
      setTimeout(() => window.location.reload(), 600);
    } catch (err) {
      setError(
        `Could not save imported data: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      setBusy(false);
    }
  }

  function cancelImport() {
    setPendingImport(null);
    setPendingFileName("");
    setError(null);
    setInfo(null);
  }

  return (
    <section className="bg-white rounded-2xl shadow-sm ring-1 ring-slate-200 p-6 space-y-6">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Export / Import vault</h2>
        <p className="text-sm text-slate-600">
          Your data is yours. Download a complete backup of every persona and
          your privacy settings, or restore from one. The file is plain JSON
          — easy to read, version-control, or move between devices.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Export */}
        <div className="rounded-xl border border-slate-200 p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-800">Export</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Download a <code className="bg-slate-100 px-1 rounded">.json</code>{" "}
              file containing all personas, the active selection, and your
              Privacy & Security settings.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExport}
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-slate-800 text-white text-sm font-medium hover:bg-slate-900 disabled:opacity-50 transition"
          >
            {busy ? "Working…" : "Download backup"}
          </button>
        </div>

        {/* Import */}
        <div className="rounded-xl border border-slate-200 p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-800">Import</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Replace your current vault with the contents of a backup file.
              You'll see a confirmation before anything is overwritten.
            </p>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={onFileSelected}
            className="hidden"
          />
          <button
            type="button"
            onClick={pickFile}
            disabled={busy}
            className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
          >
            Choose file…
          </button>
        </div>
      </div>

      {/* Confirmation card — appears between picking a valid file and the
          irreversible overwrite. The user must click Replace to commit. */}
      {pendingImport && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-amber-900">
              Confirm import — this overwrites your current vault
            </h3>
            <p className="text-xs text-amber-900/80">
              File:{" "}
              <code className="bg-white/60 px-1 rounded">
                {pendingFileName}
              </code>
              <br />
              Detected: {describeSource(pendingImport.source)} —{" "}
              {pendingImport.personaCount} persona
              {pendingImport.personaCount === 1 ? "" : "s"}
              {pendingImport.privacy ? ", privacy settings included" : ""}.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={confirmImport}
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 disabled:opacity-50 transition"
            >
              {busy ? "Replacing…" : "Replace my vault"}
            </button>
            <button
              type="button"
              onClick={cancelImport}
              disabled={busy}
              className="px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-white"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
          {error}
        </div>
      )}
      {info && !error && (
        <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          {info}
        </div>
      )}
    </section>
  );
}

function describeSource(source: ImportResult["source"]): string {
  switch (source) {
    case "bundle":
      return "Universal Vault backup";
    case "personaState":
      return "personas object";
    case "vaultData":
      return "single vault (legacy format, will be wrapped as one persona)";
  }
}

// ---------------------------------------------------------------------------
// Privacy & Security panel
// ---------------------------------------------------------------------------

function PrivacyPanel() {
  const [settings, setSettings] = useState<PrivacySettings>(DEFAULT_PRIVACY);
  const [loaded, setLoaded] = useState(false);
  const [domainInput, setDomainInput] = useState("");
  const [domainError, setDomainError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingPersist, setPendingPersist] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadPrivacySettings().then((stored) => {
      if (cancelled) return;
      setSettings(stored);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Persist immediately on every structural change. Privacy is a
   *  security-critical setting, so we don't debounce — every toggle and
   *  every domain add/remove flushes to chrome.storage in the same tick.
   *  The content script's watchPrivacy listener picks up the change and
   *  re-scans the page (or tears down UI if the user just blacklisted
   *  the active site). */
  async function persist(next: PrivacySettings) {
    setSaveError(null);
    setPendingPersist(true);
    try {
      await savePrivacySettings(next);
      setSavedAt(Date.now());
    } catch (err) {
      setSaveError(
        `Could not save: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setPendingPersist(false);
    }
  }

  function toggleSensitive(cat: SensitiveCategory) {
    const has = settings.excludedSensitive.includes(cat);
    const next: PrivacySettings = {
      ...settings,
      excludedSensitive: has
        ? settings.excludedSensitive.filter((c) => c !== cat)
        : [...settings.excludedSensitive, cat],
    };
    setSettings(next);
    void persist(next);
  }

  function addDomain() {
    setDomainError(null);
    const normalized = normalizeDomain(domainInput);
    if (!normalized) {
      setDomainError(
        "Enter a domain like 'bank.com' or a full URL — must include a '.'.",
      );
      return;
    }
    if (settings.domainBlacklist.includes(normalized)) {
      setDomainError(`'${normalized}' is already on the blacklist.`);
      return;
    }
    const next: PrivacySettings = {
      ...settings,
      domainBlacklist: [...settings.domainBlacklist, normalized],
    };
    setSettings(next);
    setDomainInput("");
    void persist(next);
  }

  function removeDomain(domain: string) {
    const next: PrivacySettings = {
      ...settings,
      domainBlacklist: settings.domainBlacklist.filter((d) => d !== domain),
    };
    setSettings(next);
    void persist(next);
  }

  return (
    <section className="bg-white rounded-2xl shadow-sm ring-1 ring-slate-200 p-6 space-y-6">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Privacy & Security</h2>
        <p className="text-sm text-slate-600">
          Tell Universal Vault what to leave alone. These rules are checked
          before any DOM scanning happens.
        </p>
      </div>

      {/* Sensitive category toggles */}
      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">
            Never autofill these question types
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            When toggled on, the extension will detect these fields by their
            label but show no button, no ghost suggestion, and no AI prompt.
          </p>
        </div>

        <div className="space-y-2">
          {SENSITIVE_CATEGORIES.map((cat) => {
            const checked = settings.excludedSensitive.includes(cat);
            return (
              <label
                key={cat}
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition ${
                  checked
                    ? "border-indigo-300 bg-indigo-50/60"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!loaded}
                  onChange={() => toggleSensitive(cat)}
                  className="mt-1 accent-indigo-600"
                />
                <div className="flex-1">
                  <div className="text-sm font-medium text-slate-800">
                    Never autofill {SENSITIVE_LABELS[cat]}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {SENSITIVE_DESCRIPTIONS[cat]}
                  </div>
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* Domain blacklist */}
      <div className="space-y-3 pt-4 border-t border-slate-200">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">
            Domain blacklist
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Sites where the extension should fully disable itself — no DOM
            scanning, no autofill UI, nothing. Subdomains are matched too:
            <code className="bg-slate-100 px-1 rounded mx-1">bank.com</code>
            also covers
            <code className="bg-slate-100 px-1 rounded mx-1">login.bank.com</code>.
          </p>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={domainInput}
            onChange={(e) => {
              setDomainInput(e.target.value);
              setDomainError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addDomain();
              }
            }}
            disabled={!loaded}
            placeholder="bank.com or https://bank.com/login"
            className="flex-1 px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:opacity-50"
          />
          <button
            type="button"
            onClick={addDomain}
            disabled={!loaded || !domainInput.trim()}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 transition"
          >
            Add
          </button>
        </div>
        {domainError && (
          <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            {domainError}
          </div>
        )}

        {settings.domainBlacklist.length === 0 ? (
          <p className="text-xs text-slate-500 italic">
            No domains blacklisted. Universal Vault is active everywhere.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {settings.domainBlacklist.map((domain) => (
              <li
                key={domain}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
              >
                <span className="font-mono text-sm text-slate-800">
                  {domain}
                </span>
                <button
                  type="button"
                  onClick={() => removeDomain(domain)}
                  className="text-xs text-rose-600 hover:underline"
                  aria-label={`Remove ${domain} from blacklist`}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 text-xs">
        {saveError && <span className="text-rose-600">{saveError}</span>}
        {!saveError && pendingPersist && (
          <span className="text-slate-500">Saving…</span>
        )}
        {!saveError && !pendingPersist && savedAt && (
          <span className="text-emerald-600">
            Saved {new Date(savedAt).toLocaleTimeString()}
          </span>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// AI keys panel
// ---------------------------------------------------------------------------

function ApiKeysPanel() {
  const [provider, setProvider] = useState<Provider>("openai");
  const [openaiKey, setOpenaiKey] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [savedOpenai, setSavedOpenai] = useState("");
  const [savedAnthropic, setSavedAnthropic] = useState("");
  const [showOpenai, setShowOpenai] = useState(false);
  const [showAnthropic, setShowAnthropic] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    readChromeStorage([OPENAI_KEY, ANTHROPIC_KEY, PROVIDER_KEY])
      .catch((): Record<string, unknown> => ({}))
      .then((stored) => {
        if (cancelled) return;
        const o = (stored[OPENAI_KEY] as string | undefined) ?? "";
        const a = (stored[ANTHROPIC_KEY] as string | undefined) ?? "";
        const p = (stored[PROVIDER_KEY] as string | undefined) ?? "openai";
        setSavedOpenai(o);
        setSavedAnthropic(a);
        setOpenaiKey(o);
        setAnthropicKey(a);
        setProvider(p === "anthropic" ? "anthropic" : "openai");
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSave() {
    setError(null);
    const trimmedOpenai = openaiKey.trim();
    const trimmedAnthropic = anthropicKey.trim();

    // Soft validation: only flag obviously wrong shapes; do not block save.
    if (trimmedOpenai && !trimmedOpenai.startsWith("sk-")) {
      setError(
        'OpenAI keys usually start with "sk-". Double-check that you copied the full key.',
      );
    }
    if (trimmedAnthropic && !trimmedAnthropic.startsWith("sk-ant-")) {
      setError(
        (prev) =>
          (prev ? prev + " " : "") +
          'Anthropic keys usually start with "sk-ant-". Double-check the value.',
      );
    }

    const updates: Record<string, unknown> = {
      [PROVIDER_KEY]: provider,
    };
    const removals: string[] = [];

    if (trimmedOpenai) updates[OPENAI_KEY] = trimmedOpenai;
    else removals.push(OPENAI_KEY);

    if (trimmedAnthropic) updates[ANTHROPIC_KEY] = trimmedAnthropic;
    else removals.push(ANTHROPIC_KEY);

    try {
      await writeChromeStorage(updates);
      if (removals.length > 0) await removeChromeStorage(removals);
    } catch (err) {
      setError(
        `Could not save to chrome.storage: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }

    setSavedOpenai(trimmedOpenai);
    setSavedAnthropic(trimmedAnthropic);
    setSavedAt(Date.now());
  }

  async function clearKey(which: Provider) {
    const key = which === "openai" ? OPENAI_KEY : ANTHROPIC_KEY;
    try {
      await removeChromeStorage([key]);
    } catch (err) {
      setError(
        `Could not remove key: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }
    if (which === "openai") {
      setOpenaiKey("");
      setSavedOpenai("");
    } else {
      setAnthropicKey("");
      setSavedAnthropic("");
    }
    setSavedAt(Date.now());
  }

  return (
    <section className="bg-white rounded-2xl shadow-sm ring-1 ring-slate-200 p-6 space-y-6">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">AI Provider</h2>
        <p className="text-sm text-slate-600">
          Bring your own key. The extension calls the model directly from your
          browser using this key — we never proxy or see your requests.
        </p>
      </div>

      <fieldset className="flex flex-wrap gap-3">
        <legend className="sr-only">Active provider</legend>
        {(["openai", "anthropic"] as Provider[]).map((p) => (
          <label
            key={p}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg border cursor-pointer text-sm font-medium transition ${
              provider === p
                ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <input
              type="radio"
              name="provider"
              value={p}
              checked={provider === p}
              onChange={() => setProvider(p)}
              className="accent-indigo-600"
            />
            {p === "openai" ? "OpenAI" : "Anthropic"}
          </label>
        ))}
      </fieldset>

      <KeyField
        label="OpenAI API key"
        placeholder="sk-..."
        value={openaiKey}
        onChange={setOpenaiKey}
        show={showOpenai}
        onToggleShow={() => setShowOpenai((v) => !v)}
        savedPreview={savedOpenai ? maskKey(savedOpenai) : null}
        onClear={savedOpenai ? () => clearKey("openai") : undefined}
        helpHref="https://platform.openai.com/api-keys"
      />

      <KeyField
        label="Anthropic API key"
        placeholder="sk-ant-..."
        value={anthropicKey}
        onChange={setAnthropicKey}
        show={showAnthropic}
        onToggleShow={() => setShowAnthropic((v) => !v)}
        savedPreview={savedAnthropic ? maskKey(savedAnthropic) : null}
        onClear={savedAnthropic ? () => clearKey("anthropic") : undefined}
        helpHref="https://console.anthropic.com/settings/keys"
      />

      {error && (
        <div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={!loaded}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 transition"
        >
          Save keys
        </button>
        {savedAt && (
          <span className="text-xs text-emerald-600">
            Saved {new Date(savedAt).toLocaleTimeString()}
          </span>
        )}
      </div>
    </section>
  );
}

interface KeyFieldProps {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  show: boolean;
  onToggleShow: () => void;
  savedPreview: string | null;
  onClear?: () => void;
  helpHref: string;
}

function KeyField({
  label,
  placeholder,
  value,
  onChange,
  show,
  onToggleShow,
  savedPreview,
  onClear,
  helpHref,
}: KeyFieldProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label className="text-sm font-medium text-slate-700">{label}</label>
        <a
          href={helpHref}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-indigo-600 hover:underline"
        >
          Get a key →
        </a>
      </div>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <input
            type={show ? "text" : "password"}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            className="w-full px-3 py-2 pr-20 rounded-lg border border-slate-200 bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          />
          <button
            type="button"
            onClick={onToggleShow}
            className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 text-xs text-slate-500 hover:text-slate-700"
          >
            {show ? "Hide" : "Show"}
          </button>
        </div>
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            className="px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-600 hover:bg-slate-50"
          >
            Remove
          </button>
        )}
      </div>
      <div className="text-xs text-slate-500 h-4">
        {savedPreview ? (
          <>
            Saved key:{" "}
            <span className="font-mono text-slate-700">{savedPreview}</span>
          </>
        ) : (
          <>Not set</>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vault editor panel
// ---------------------------------------------------------------------------

function VaultEditorPanel() {
  const [data, setData] = useState<VaultData>(DEFAULT_DATA);
  const [activeTab, setActiveTab] = useState<TabId>("jobs");
  const [loaded, setLoaded] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [rawMode, setRawMode] = useState(false);
  const [rawText, setRawText] = useState("");
  const [rawError, setRawError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadActiveVault().then((stored) => {
      if (cancelled) return;
      setData(stored);
      setRawText(JSON.stringify(stored, null, 2));
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function updateField(tab: TabId, field: string, value: string) {
    setData((prev) => {
      const next: VaultData = {
        ...prev,
        [tab]: { ...(prev[tab] as unknown as Record<string, string>), [field]: value },
      };
      setRawText(JSON.stringify(next, null, 2));
      return next;
    });
    setDirty(true);
  }

  function clearField(tab: TabId, field: string) {
    updateField(tab, field, "");
  }

  function clearTab(tab: TabId) {
    if (
      !confirm(
        `Clear all "${TAB_LABELS[tab]}" fields? This wipes only this category.`,
      )
    ) {
      return;
    }
    setData((prev) => {
      const blank = Object.fromEntries(
        Object.keys(DEFAULT_DATA[tab]).map((k) => [k, ""]),
      ) as unknown as VaultData[typeof tab];
      const next: VaultData = { ...prev, [tab]: blank };
      setRawText(JSON.stringify(next, null, 2));
      return next;
    });
    setDirty(true);
  }

  async function resetEverything() {
    if (
      !confirm(
        "Delete ALL Universal Vault data across every category? This cannot be undone.",
      )
    ) {
      return;
    }
    try {
      await saveVaultStrict(DEFAULT_DATA);
    } catch (err) {
      setSaveError(
        `Could not reset: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    setData(DEFAULT_DATA);
    setRawText(JSON.stringify(DEFAULT_DATA, null, 2));
    setSavedAt(Date.now());
    setDirty(false);
    setRawError(null);
    setSaveError(null);
  }

  async function handleSave() {
    setSaveError(null);
    let toSave: VaultData;
    if (rawMode) {
      try {
        const parsed = JSON.parse(rawText);
        toSave = mergeWithDefaults(parsed);
      } catch (err) {
        setRawError(
          err instanceof Error ? err.message : "Invalid JSON — could not save.",
        );
        return;
      }
    } else {
      toSave = data;
    }
    try {
      await saveVaultStrict(toSave);
    } catch (err) {
      setSaveError(
        `Could not save: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    setData(toSave);
    setRawText(JSON.stringify(toSave, null, 2));
    setRawError(null);
    setSavedAt(Date.now());
    setDirty(false);
  }

  function toggleRawMode() {
    if (!rawMode) {
      // Switching INTO raw mode: refresh the text from current data.
      setRawText(JSON.stringify(data, null, 2));
      setRawError(null);
      setRawMode(true);
      return;
    }
    // Switching OUT of raw mode: warn if there are unsaved raw edits.
    const currentRaw = JSON.stringify(data, null, 2);
    if (rawText.trim() !== currentRaw.trim()) {
      const ok = confirm(
        "You have unsaved changes in the JSON editor. Discard them and switch to the form view?",
      );
      if (!ok) return;
    }
    setRawError(null);
    setRawMode(false);
  }

  const fieldKeys = useMemo(
    () =>
      Object.keys(DEFAULT_DATA[activeTab]) as Array<
        keyof (typeof DEFAULT_DATA)[typeof activeTab]
      >,
    [activeTab],
  );

  return (
    <section className="bg-white rounded-2xl shadow-sm ring-1 ring-slate-200 p-6 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold">Vault data</h2>
          <p className="text-sm text-slate-600">
            Fix anything the document parser misread, fill in missing fields,
            or clear values. Stored at{" "}
            <code className="bg-slate-200 px-1.5 py-0.5 rounded text-[12px]">
              {STORAGE_KEY}
            </code>
            .
          </p>
        </div>
        <button
          type="button"
          onClick={toggleRawMode}
          className="text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 whitespace-nowrap"
        >
          {rawMode ? "Form view" : "Edit raw JSON"}
        </button>
      </div>

      {!rawMode && (
        <>
          <div className="flex flex-wrap gap-2 border-b border-slate-200">
            {VALID_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`px-4 py-2 text-sm font-medium -mb-px border-b-2 transition ${
                  activeTab === tab
                    ? "border-indigo-600 text-indigo-700"
                    : "border-transparent text-slate-500 hover:text-slate-700"
                }`}
              >
                {TAB_LABELS[tab]}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {fieldKeys.map((field) => {
              const fieldStr = field as string;
              const description = (
                VAULT_SCHEMA_DESCRIPTION[activeTab] as Record<string, string>
              )[fieldStr];
              const value =
                ((data[activeTab] as unknown as Record<string, string>)[fieldStr] ?? "");
              return (
                <div key={fieldStr} className="grid grid-cols-12 gap-3 items-start">
                  <div className="col-span-4">
                    <label className="text-sm font-medium text-slate-700 block">
                      {fieldStr}
                    </label>
                    {description && (
                      <p className="text-xs text-slate-500 mt-0.5">
                        {description}
                      </p>
                    )}
                  </div>
                  <div className="col-span-7">
                    <input
                      type="text"
                      value={value}
                      onChange={(e) =>
                        updateField(activeTab, fieldStr, e.target.value)
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                    />
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => clearField(activeTab, fieldStr)}
                      title="Clear field"
                      className="px-2 py-2 text-slate-400 hover:text-rose-600 transition"
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => clearTab(activeTab)}
              className="text-xs text-rose-600 hover:underline"
            >
              Clear all {TAB_LABELS[activeTab]} fields
            </button>
          </div>
        </>
      )}

      {rawMode && (
        <div className="space-y-2">
          <textarea
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setDirty(true);
              setRawError(null);
            }}
            spellCheck={false}
            rows={20}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          {rawError && (
            <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {rawError}
            </div>
          )}
          <p className="text-xs text-slate-500">
            Unknown keys are dropped on save and missing categories are
            restored to defaults.
          </p>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-200">
        <button
          type="button"
          onClick={resetEverything}
          className="text-xs text-rose-600 hover:underline"
        >
          Delete all vault data
        </button>
        <div className="flex items-center gap-3">
          {saveError && (
            <span className="text-xs text-rose-600">{saveError}</span>
          )}
          {!saveError && savedAt && !dirty && (
            <span className="text-xs text-emerald-600">
              Saved {new Date(savedAt).toLocaleTimeString()}
            </span>
          )}
          {!saveError && dirty && (
            <span className="text-xs text-amber-600">Unsaved changes</span>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={!loaded}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 transition"
          >
            Save vault
          </button>
        </div>
      </div>
    </section>
  );
}
