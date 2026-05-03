/**
 * Privacy & Security settings: sensitive-field exclusions and domain
 * blacklist. Stored under PRIVACY_KEY in chrome.storage.local so the
 * content script and the Options page see the same source of truth.
 *
 * Two orthogonal controls:
 *  - excludedSensitive: a list of sensitive question categories
 *    ("ssn", "demographics") the user has opted out of autofilling. The
 *    content script detects these by label patterns and refuses to
 *    autofill, suggest, or AI-generate for them.
 *  - domainBlacklist: a list of host suffixes (e.g. "bank.com") where
 *    the extension fully disables itself — no DOM scanning, no UI, no
 *    autofill, no AI. Subdomains are matched too: "bank.com" disables
 *    the extension on "login.bank.com".
 */

export type SensitiveCategory = "ssn" | "demographics";

export const SENSITIVE_CATEGORIES: SensitiveCategory[] = ["ssn", "demographics"];

export const SENSITIVE_LABELS: Record<SensitiveCategory, string> = {
  ssn: "Social Security / Tax ID",
  demographics: "Equal Opportunity / Demographic questions",
};

export const SENSITIVE_DESCRIPTIONS: Record<SensitiveCategory, string> = {
  ssn:
    "Skip any field whose label looks like Social Security Number, SSN, or Tax ID — common on US payroll, mortgage, and finance forms.",
  demographics:
    "Skip self-identification questions (race, ethnicity, gender identity, pronouns, sexual orientation, veteran status, disability status, EEO).",
};

export interface PrivacySettings {
  excludedSensitive: SensitiveCategory[];
  domainBlacklist: string[];
}

export const PRIVACY_KEY = "universal_vault_privacy";

export const DEFAULT_PRIVACY: PrivacySettings = {
  excludedSensitive: [],
  domainBlacklist: [],
};

/** Reduce a user-typed entry like "https://login.Bank.com/account?x=1" to
 *  a bare lowercased host "login.bank.com". Returns null when nothing
 *  usable can be extracted so the caller can refuse to add empty rows. */
export function normalizeDomain(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  // If it looks like a URL, let URL handle it; otherwise treat as a host.
  let host = trimmed;
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(trimmed)) {
    try {
      host = new URL(trimmed).hostname;
    } catch {
      return null;
    }
  } else {
    // Strip any path, query, or trailing slash the user pasted in.
    host = trimmed.split("/")[0]?.split("?")[0] ?? "";
  }
  // Strip a leading "www." so "www.bank.com" and "bank.com" dedupe.
  host = host.replace(/^www\./, "");
  // Reject obviously bad shapes (no dot, whitespace inside) so users
  // can't accidentally blacklist their entire browsing.
  if (!host || /\s/.test(host) || !host.includes(".")) return null;
  return host;
}

/** True when `host` matches any blacklist entry, exactly or as a
 *  subdomain. "bank.com" matches both "bank.com" and "login.bank.com",
 *  but NOT "fakebank.com" (the suffix check requires a dot boundary). */
export function isHostBlacklisted(host: string, blacklist: string[]): boolean {
  if (!host) return false;
  const h = host.toLowerCase().replace(/^www\./, "");
  for (const raw of blacklist) {
    const entry = raw.toLowerCase();
    if (!entry) continue;
    if (h === entry) return true;
    if (h.endsWith("." + entry)) return true;
  }
  return false;
}

function isSensitiveCategory(value: unknown): value is SensitiveCategory {
  return value === "ssn" || value === "demographics";
}

/** Defensive parse: drop unknown keys, dedupe domain entries, force the
 *  shape so a corrupted storage value can never crash the content script
 *  (which would leave the user with no autofill at all). */
export function parsePrivacy(raw: unknown): PrivacySettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PRIVACY };
  const obj = raw as Record<string, unknown>;
  const sensitive = Array.isArray(obj.excludedSensitive)
    ? Array.from(
        new Set(
          (obj.excludedSensitive as unknown[]).filter(isSensitiveCategory),
        ),
      )
    : [];
  const domains = Array.isArray(obj.domainBlacklist)
    ? Array.from(
        new Set(
          (obj.domainBlacklist as unknown[])
            .filter((v): v is string => typeof v === "string")
            .map((v) => normalizeDomain(v))
            .filter((v): v is string => v !== null),
        ),
      )
    : [];
  return { excludedSensitive: sensitive, domainBlacklist: domains };
}

export function loadPrivacySettings(): Promise<PrivacySettings> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      resolve({ ...DEFAULT_PRIVACY });
      return;
    }
    chrome.storage.local.get([PRIVACY_KEY], (result) => {
      resolve(parsePrivacy(result?.[PRIVACY_KEY]));
    });
  });
}

export function savePrivacySettings(value: PrivacySettings): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      resolve();
      return;
    }
    const sanitized = parsePrivacy(value);
    chrome.storage.local.set({ [PRIVACY_KEY]: sanitized }, () => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message ?? "Storage write failed"));
        return;
      }
      resolve();
    });
  });
}

/** Subscribe to privacy-setting changes from any source (Options page in
 *  another tab, another device sync, etc). Returns an unsubscribe fn. */
export function watchPrivacySettings(
  handler: (next: PrivacySettings) => void,
): () => void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) {
    return () => undefined;
  }
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if (area !== "local" || !(PRIVACY_KEY in changes)) return;
    handler(parsePrivacy(changes[PRIVACY_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
