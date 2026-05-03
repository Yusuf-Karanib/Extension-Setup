/**
 * Dealbreaker preferences.
 *
 * Lives in chrome.storage.local under its own key (not inside the
 * vault/persona blob) so the content script can read these
 * preferences without loading or merging vault state — important
 * because the dealbreaker check runs *before* any DOM scanning, on
 * every page load.
 */

export interface Dealbreakers {
  /** Minimum acceptable salary in USD (annual). Only enforced when
   *  `minSalaryEnabled` is true. Stored as a number so we can compare
   *  directly against the parsed SalaryRange.max from page-analysis. */
  minSalary: number;
  minSalaryEnabled: boolean;
  /** When true, any job that explicitly requires on-site / relocation
   *  is treated as a dealbreaker. Implemented in content.ts as
   *  "remote signal is missing/false on the job page". */
  remoteOnly: boolean;
  /** When true, any job that says it does NOT sponsor visas (or
   *  requires existing US auth) is treated as a dealbreaker. */
  sponsorshipRequired: boolean;
}

export const DEFAULT_DEALBREAKERS: Dealbreakers = {
  minSalary: 0,
  minSalaryEnabled: false,
  remoteOnly: false,
  sponsorshipRequired: false,
};

export const DEALBREAKERS_STORAGE_KEY = "universal_vault_dealbreakers";

function sanitize(raw: unknown): Dealbreakers {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const minSalaryRaw = obj.minSalary;
  const minSalary =
    typeof minSalaryRaw === "number" && Number.isFinite(minSalaryRaw)
      ? Math.max(0, Math.floor(minSalaryRaw))
      : 0;
  return {
    minSalary,
    minSalaryEnabled: obj.minSalaryEnabled === true,
    remoteOnly: obj.remoteOnly === true,
    sponsorshipRequired: obj.sponsorshipRequired === true,
  };
}

export function loadDealbreakers(): Promise<Dealbreakers> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      resolve(DEFAULT_DEALBREAKERS);
      return;
    }
    chrome.storage.local.get([DEALBREAKERS_STORAGE_KEY], (result) => {
      resolve(sanitize(result[DEALBREAKERS_STORAGE_KEY]));
    });
  });
}

export function saveDealbreakers(value: Dealbreakers): Promise<void> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      resolve();
      return;
    }
    chrome.storage.local.set(
      { [DEALBREAKERS_STORAGE_KEY]: sanitize(value) },
      () => resolve(),
    );
  });
}

export function watchDealbreakers(
  handler: (value: Dealbreakers) => void,
): () => void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) {
    return () => {};
  }
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ): void => {
    if (area !== "local" || !(DEALBREAKERS_STORAGE_KEY in changes)) return;
    handler(sanitize(changes[DEALBREAKERS_STORAGE_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Pure function — returns the list of violation keys for a scraped
 *  job page given the user's dealbreakers. Empty array means the job
 *  passes. Each entry is a short stable id used to render the banner. */
export type DealbreakerViolation =
  | "min-salary"
  | "remote-required"
  | "sponsorship-required";

export interface JobSignals {
  /** Maximum salary on the listing in USD. Undefined when we couldn't
   *  parse a salary at all — in that case we DO NOT trigger min-salary,
   *  to avoid false positives on listings that simply omit comp. */
  salaryMax?: number;
  /** True when the listing explicitly mentions remote, false when it
   *  explicitly says onsite/relocation, undefined when unknown.
   *  Treat undefined as "unknown" — don't fire remote-only on silence. */
  remote?: boolean;
  /** True when the listing explicitly states no sponsorship / requires
   *  existing US auth. Treat anything else as not-a-dealbreaker. */
  noSponsorship?: boolean;
}

export function evaluateDealbreakers(
  signals: JobSignals,
  prefs: Dealbreakers,
): DealbreakerViolation[] {
  const out: DealbreakerViolation[] = [];
  if (
    prefs.minSalaryEnabled &&
    prefs.minSalary > 0 &&
    typeof signals.salaryMax === "number" &&
    signals.salaryMax < prefs.minSalary
  ) {
    out.push("min-salary");
  }
  if (prefs.remoteOnly && signals.remote === false) {
    out.push("remote-required");
  }
  if (prefs.sponsorshipRequired && signals.noSponsorship === true) {
    out.push("sponsorship-required");
  }
  return out;
}

export function describeViolations(
  violations: DealbreakerViolation[],
  prefs: Dealbreakers,
): string {
  const parts: string[] = [];
  for (const v of violations) {
    if (v === "min-salary") {
      parts.push(
        `salary below your $${prefs.minSalary.toLocaleString()} minimum`,
      );
    } else if (v === "remote-required") {
      parts.push("not remote");
    } else if (v === "sponsorship-required") {
      parts.push("no visa sponsorship");
    }
  }
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}
