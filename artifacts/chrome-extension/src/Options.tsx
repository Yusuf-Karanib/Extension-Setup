import { useEffect, useMemo, useState } from "react";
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
  getActivePersona,
  loadPersonaState,
  savePersonaState,
  updateActivePersonaData,
} from "./lib/personas";
import {
  DEFAULT_PRIVACY,
  SENSITIVE_CATEGORIES,
  SENSITIVE_DESCRIPTIONS,
  SENSITIVE_LABELS,
  loadPrivacySettings,
  normalizeDomain,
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
      </div>
    </div>
  );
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
