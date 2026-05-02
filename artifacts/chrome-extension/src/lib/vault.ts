export type TabId = "jobs" | "rentals" | "startups" | "freelance";

export interface JobsData {
  fullName: string;
  email: string;
  resumeLink: string;
  linkedinUrl: string;
  portfolioUrl: string;
  targetSalary: string;
  yearsExperience: string;
  preferredLocations: string;
  skills: string;
  workAuthorization: string;
}

export interface RentalsData {
  fullName: string;
  email: string;
  phone: string;
  annualIncome: string;
  creditScore: string;
  employmentStatus: string;
  currentEmployer: string;
  moveInDate: string;
  preferredCity: string;
  hasPets: string;
  petDetails: string;
}

export interface StartupsData {
  founderName: string;
  email: string;
  companyName: string;
  oneLiner: string;
  industry: string;
  stage: string;
  mrr: string;
  arr: string;
  teamSize: string;
  pitchDeckUrl: string;
  websiteUrl: string;
}

export interface FreelanceData {
  fullName: string;
  email: string;
  primaryService: string;
  hourlyRate: string;
  weeklyAvailability: string;
  yearsExperience: string;
  portfolioUrl: string;
  preferredProjects: string;
  timezone: string;
}

export interface VaultData {
  jobs: JobsData;
  rentals: RentalsData;
  startups: StartupsData;
  freelance: FreelanceData;
}

export type PartialVaultData = {
  [K in TabId]?: Partial<VaultData[K]>;
};

export const STORAGE_KEY = "universal_vault_data";

export const DEFAULT_DATA: VaultData = {
  jobs: {
    fullName: "",
    email: "",
    resumeLink: "",
    linkedinUrl: "",
    portfolioUrl: "",
    targetSalary: "",
    yearsExperience: "",
    preferredLocations: "",
    skills: "",
    workAuthorization: "",
  },
  rentals: {
    fullName: "",
    email: "",
    phone: "",
    annualIncome: "",
    creditScore: "",
    employmentStatus: "",
    currentEmployer: "",
    moveInDate: "",
    preferredCity: "",
    hasPets: "no",
    petDetails: "",
  },
  startups: {
    founderName: "",
    email: "",
    companyName: "",
    oneLiner: "",
    industry: "",
    stage: "",
    mrr: "",
    arr: "",
    teamSize: "",
    pitchDeckUrl: "",
    websiteUrl: "",
  },
  freelance: {
    fullName: "",
    email: "",
    primaryService: "",
    hourlyRate: "",
    weeklyAvailability: "",
    yearsExperience: "",
    portfolioUrl: "",
    preferredProjects: "",
    timezone: "",
  },
};

export const VAULT_SCHEMA_DESCRIPTION = {
  jobs: {
    fullName: "Candidate full legal name",
    email: "Candidate email",
    resumeLink: "URL to a hosted resume / CV",
    linkedinUrl: "LinkedIn profile URL",
    portfolioUrl: "Personal site or portfolio URL",
    targetSalary: "Target / expected salary, numbers only",
    yearsExperience: "Total years of professional experience",
    preferredLocations: "Comma-separated preferred work locations",
    skills: "Comma-separated top professional skills",
    workAuthorization: "One of: citizen | permanent_resident | visa_required | other",
  },
  rentals: {
    fullName: "Renter full legal name",
    email: "Renter email",
    phone: "Renter phone number",
    annualIncome: "Annual gross income, numbers only",
    creditScore: "Credit score, numeric",
    employmentStatus: "One of: full_time | part_time | self_employed | contract | student | retired",
    currentEmployer: "Current employer name",
    moveInDate: "Desired move-in date in YYYY-MM-DD",
    preferredCity: "Preferred city / neighborhood",
    hasPets: "yes or no",
    petDetails: "Details about pets if any",
  },
  startups: {
    founderName: "Primary founder name",
    email: "Founder email",
    companyName: "Company / startup name",
    oneLiner: "Short company description / elevator pitch",
    industry: "Industry or vertical",
    stage: "One of: pre_seed | seed | series_a | series_b | growth | bootstrapped",
    mrr: "Monthly recurring revenue, numbers only",
    arr: "Annual recurring revenue, numbers only",
    teamSize: "Team size, numeric",
    pitchDeckUrl: "URL to pitch deck",
    websiteUrl: "Company website URL",
  },
  freelance: {
    fullName: "Freelancer full name",
    email: "Freelancer email",
    primaryService: "Primary service offered",
    hourlyRate: "Hourly rate in USD, numbers only",
    weeklyAvailability: "Hours available per week, numeric",
    yearsExperience: "Years of freelance experience",
    portfolioUrl: "Portfolio URL",
    preferredProjects: "Description of preferred project types",
    timezone: "Timezone (e.g. UTC-5 EST)",
  },
} as const;

export function mergeWithDefaults(stored: Partial<VaultData> | null | undefined): VaultData {
  const safe = stored ?? {};
  return {
    jobs: { ...DEFAULT_DATA.jobs, ...(safe.jobs ?? {}) },
    rentals: { ...DEFAULT_DATA.rentals, ...(safe.rentals ?? {}) },
    startups: { ...DEFAULT_DATA.startups, ...(safe.startups ?? {}) },
    freelance: { ...DEFAULT_DATA.freelance, ...(safe.freelance ?? {}) },
  };
}

export function loadFromStorage(): Promise<VaultData> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        resolve(mergeWithDefaults(parsed));
      } catch {
        resolve(mergeWithDefaults(null));
      }
      return;
    }
    chrome.storage.local.get([STORAGE_KEY], (result) => {
      resolve(mergeWithDefaults(result[STORAGE_KEY] ?? null));
    });
  });
}

export function saveToStorage(data: VaultData): Promise<void> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch {
        // ignore
      }
      resolve();
      return;
    }
    chrome.storage.local.set({ [STORAGE_KEY]: data }, () => resolve());
  });
}

export function watchStorage(handler: (data: VaultData) => void): () => void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) {
    return () => {};
  }
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if (area !== "local" || !(STORAGE_KEY in changes)) return;
    handler(mergeWithDefaults(changes[STORAGE_KEY].newValue ?? null));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export interface MergeResult {
  merged: VaultData;
  changedFields: number;
}

export const VALID_TABS: readonly TabId[] = [
  "jobs",
  "rentals",
  "startups",
  "freelance",
] as const;

/**
 * Merge a partial vault (e.g. from a parsed PDF) into existing data.
 *
 * - Only known tab keys and known field keys are accepted (defensive against
 *   unexpected LLM output shapes).
 * - When `overwrite` is false, fields that still hold the schema default
 *   (e.g. `hasPets: "no"`) are treated as empty so the parser can populate
 *   them. Otherwise the existing user value wins.
 */
export function mergeParsedIntoVault(
  existing: VaultData,
  incoming: PartialVaultData,
  overwrite: boolean,
): MergeResult {
  const merged: VaultData = {
    jobs: { ...existing.jobs },
    rentals: { ...existing.rentals },
    startups: { ...existing.startups },
    freelance: { ...existing.freelance },
  };
  let changedFields = 0;

  if (!incoming || typeof incoming !== "object") {
    return { merged, changedFields };
  }

  VALID_TABS.forEach((tab) => {
    const incomingTab = incoming[tab];
    if (!incomingTab || typeof incomingTab !== "object") return;
    const target = merged[tab] as unknown as Record<string, string>;
    const defaultsForTab = DEFAULT_DATA[tab] as unknown as Record<string, string>;
    Object.entries(incomingTab).forEach(([key, rawValue]) => {
      if (!Object.prototype.hasOwnProperty.call(defaultsForTab, key)) return;
      const newValue =
        rawValue === null || rawValue === undefined
          ? ""
          : String(rawValue).trim();
      if (!newValue) return;
      const currentValue = (target[key] ?? "").trim();
      const defaultValue = (defaultsForTab[key] ?? "").trim();
      const isEffectivelyEmpty =
        !currentValue || currentValue === defaultValue;
      if (!isEffectivelyEmpty && !overwrite) return;
      if (currentValue === newValue) return;
      target[key] = newValue;
      changedFields += 1;
    });
  });

  return { merged, changedFields };
}
