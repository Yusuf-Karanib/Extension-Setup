import type { VaultData } from "./vault";

export type PageCategory = "jobs" | "rentals" | "startups" | "unknown";

export interface SalaryRange {
  min?: number;
  max?: number;
  raw: string;
}

export interface ScrapedPage {
  category: PageCategory;
  url: string;
  title: string;
  textSample: string;
  // Concatenated text of the Requirements / Qualifications / Description /
  // Responsibilities sections, when the content script could find them as
  // distinct sections in the DOM. We surface this so the popup's skill
  // matcher can weight keywords that appear inside the actual requirements
  // block (rather than ones mentioned elsewhere on the page — nav, related
  // jobs, footer boilerplate). Falls back to the full page text when no
  // requirements section was identifiable.
  requirementsText?: string;

  // Jobs
  salary?: SalaryRange;
  yearsRequired?: number;
  skills?: string[];
  requiresUSAuth?: boolean;
  noVisaSponsorship?: boolean;
  remote?: boolean;
  jobLocation?: string;

  // Rentals
  rent?: { amount: number; raw: string };
  incomeMultiple?: number;
  minCreditScore?: number;
  petsAllowed?: boolean;

  // Startups / VC
  vcStages?: string[];
  vcCheckSize?: SalaryRange;
  vcSectors?: string[];
}

export interface MatchSignal {
  label: string;
  detail?: string;
}

export interface MatchResult {
  score: number;
  category: PageCategory;
  matched: MatchSignal[];
  missingKeywords: MatchSignal[];
  redFlags: MatchSignal[];
}

const COMMON_SKILL_KEYWORDS = [
  "react",
  "typescript",
  "javascript",
  "node",
  "node.js",
  "python",
  "go",
  "golang",
  "rust",
  "java",
  "kotlin",
  "swift",
  "ruby",
  "rails",
  "django",
  "flask",
  "fastapi",
  "express",
  "next.js",
  "nextjs",
  "nuxt",
  "vue",
  "angular",
  "svelte",
  "redux",
  "graphql",
  "rest",
  "grpc",
  "postgres",
  "postgresql",
  "mysql",
  "mongodb",
  "redis",
  "elasticsearch",
  "snowflake",
  "bigquery",
  "kafka",
  "rabbitmq",
  "aws",
  "gcp",
  "azure",
  "kubernetes",
  "docker",
  "terraform",
  "ansible",
  "ci/cd",
  "github actions",
  "tailwind",
  "css",
  "html",
  "figma",
  "design systems",
  "machine learning",
  "ml",
  "ai",
  "llm",
  "pytorch",
  "tensorflow",
  "data engineering",
  "data science",
  "sql",
  "etl",
  "spark",
  "dbt",
  "product management",
  "agile",
  "scrum",
];

const VC_STAGES = [
  { key: "pre_seed", patterns: [/\bpre[\s-]?seed\b/i] },
  { key: "seed", patterns: [/\bseed\b/i] },
  { key: "series_a", patterns: [/\bseries[\s-]?a\b/i] },
  { key: "series_b", patterns: [/\bseries[\s-]?b\b/i] },
  { key: "growth", patterns: [/\b(growth|late[\s-]?stage)\b/i] },
];

function parseMoney(raw: string): number | undefined {
  const cleaned = raw.replace(/[\s,$]/g, "").toLowerCase();
  const m = /^(\d+(?:\.\d+)?)([km])?$/.exec(cleaned);
  if (!m) return undefined;
  let n = parseFloat(m[1]);
  if (m[2] === "k") n *= 1_000;
  if (m[2] === "m") n *= 1_000_000;
  return n;
}

const MONEY_TOKEN = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?\s*[kKmM]?|\d+(?:\.\d+)?\s*[kKmM]?|\d{4,}(?:\.\d+)?`;
const RANGE_SEP = String.raw`(?:\s*(?:-|–|—|to)\s*)`;

export function extractSalary(text: string): SalaryRange | undefined {
  const rangeRe = new RegExp(
    String.raw`\$\s*(${MONEY_TOKEN})${RANGE_SEP}\$?\s*(${MONEY_TOKEN})`,
  );
  const range = rangeRe.exec(text);
  if (range) {
    const min = parseMoney(range[1]);
    const max = parseMoney(range[2]);
    // Filter out tiny amounts that are likely not salaries (e.g. "$5 to $10")
    if (min !== undefined && max !== undefined && max >= 1_000) {
      return { min, max, raw: range[0] };
    }
  }
  const singleRe = new RegExp(
    String.raw`\$\s*(${MONEY_TOKEN})(?!\s*(?:/|per)\s*(?:mo|month|hr|hour))`,
  );
  const single = singleRe.exec(text);
  if (single) {
    const n = parseMoney(single[1]);
    if (n !== undefined && n >= 10_000) {
      return { min: n, max: n, raw: single[0] };
    }
  }
  return undefined;
}

export function extractYearsRequired(text: string): number | undefined {
  // Matches: "5 years", "5+ years", "5-7 years", "5 to 7 years", "at least 5 years"
  const m =
    /(\d+)\s*(?:\+|(?:\s*(?:-|–|—|to)\s*\d+))?\s*years?\s*(?:of\s+)?(?:professional\s+)?(?:experience|exp\b)/i.exec(
      text,
    );
  if (!m) return undefined;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) ? n : undefined;
}

export function extractSkills(text: string, vaultSkills?: string): string[] {
  const lower = text.toLowerCase();
  const found = new Set<string>();
  for (const kw of COMMON_SKILL_KEYWORDS) {
    const re = new RegExp(`\\b${kw.replace(/[.+]/g, "\\$&")}\\b`, "i");
    if (re.test(lower)) found.add(kw);
  }
  if (vaultSkills) {
    for (const raw of vaultSkills.split(/[,;\n]/)) {
      const skill = raw.trim().toLowerCase();
      if (!skill || skill.length < 2) continue;
      const re = new RegExp(
        `\\b${skill.replace(/[.+*?^${}()|[\]\\]/g, "\\$&")}\\b`,
        "i",
      );
      if (re.test(lower)) found.add(skill);
    }
  }
  return Array.from(found);
}

export function extractRent(text: string): { amount: number; raw: string } | undefined {
  // Accept "$2,500/mo", "$2500/month", "$2500 per month"
  const m =
    /\$\s*(\d{1,3}(?:,\d{3})+|\d{3,6})\s*(?:\/|per\s+)\s*(?:mo|month)\b/i.exec(
      text,
    );
  if (!m) return undefined;
  const amount = parseMoney(m[1]);
  if (amount === undefined || amount < 100) return undefined;
  return { amount, raw: m[0] };
}

export function extractIncomeMultiple(text: string): number | undefined {
  const m =
    /(\d+(?:\.\d+)?)\s*x\s*(?:the\s+)?(?:monthly\s+)?rent/i.exec(text) ||
    /income\s+(?:of\s+)?(?:at\s+least\s+)?(\d+(?:\.\d+)?)\s*x/i.exec(text);
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) ? n : undefined;
}

export function extractMinCredit(text: string): number | undefined {
  const m =
    /(?:minimum|min\.?|required|min\.?\s*required)\s*credit\s*(?:score)?\s*(?:of\s+)?(\d{3})/i.exec(
      text,
    ) || /credit\s*score\s*(?:of\s+)?(\d{3})\+?/i.exec(text);
  if (!m) return undefined;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n >= 300 && n <= 850 ? n : undefined;
}

export function extractPetsAllowed(text: string): boolean | undefined {
  if (/\bno\s+pets\b/i.test(text)) return false;
  if (/\bpets?\s+(?:allowed|welcome|ok|friendly)\b/i.test(text)) return true;
  if (/\bpet[\s-]?friendly\b/i.test(text)) return true;
  return undefined;
}

export function extractRequiresUSAuth(text: string): boolean {
  return /\b(?:must\s+be\s+(?:a\s+)?(?:us|u\.s\.)\s+citizen|us\s+citizenship\s+required|authorized\s+to\s+work\s+in\s+the\s+(?:us|u\.s\.|united\s+states))\b/i.test(
    text,
  );
}

export function extractNoVisaSponsorship(text: string): boolean {
  return /\b(?:cannot|unable|not\s+able|do\s+not|don['’]t)\s+(?:sponsor|provide\s+sponsorship)|no\s+(?:visa\s+)?sponsorship/i.test(
    text,
  );
}

export function extractRemote(text: string): boolean | undefined {
  if (/\b(?:fully\s+)?remote\b/i.test(text)) return true;
  if (/\bon[\s-]?site\s+only\b/i.test(text)) return false;
  return undefined;
}

export function extractVcStages(text: string): string[] {
  const stages = new Set<string>();
  for (const s of VC_STAGES) {
    if (s.patterns.some((re) => re.test(text))) stages.add(s.key);
  }
  return Array.from(stages);
}

export function extractVcCheckSize(text: string): SalaryRange | undefined {
  const m =
    /check\s*size[^$]{0,40}\$\s*(\d+(?:\.\d+)?\s*[kKmM]?)\s*(?:-|–|—|to)\s*\$?\s*(\d+(?:\.\d+)?\s*[kKmM]?)/i.exec(
      text,
    );
  if (m) {
    return {
      min: parseMoney(m[1]),
      max: parseMoney(m[2]),
      raw: m[0],
    };
  }
  const single = /check\s*size[^$]{0,40}\$\s*(\d+(?:\.\d+)?\s*[kKmM]?)/i.exec(
    text,
  );
  if (single) {
    const n = parseMoney(single[1]);
    return n ? { min: n, max: n, raw: single[0] } : undefined;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Match scoring
// ---------------------------------------------------------------------------

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function parseNumeric(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const cleaned = s.replace(/[$,\s]/g, "");
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

export function computeMatch(
  scraped: ScrapedPage,
  vault: VaultData,
): MatchResult {
  const matched: MatchSignal[] = [];
  const missingKeywords: MatchSignal[] = [];
  const redFlags: MatchSignal[] = [];

  if (scraped.category === "jobs") {
    const vaultSkills = (vault.jobs.skills || "")
      .split(/[,;\n]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const pageSkills = (scraped.skills || []).map((s) => s.toLowerCase());

    const SKILL_SYNONYMS: Record<string, string[]> = {
      js: ["javascript"],
      javascript: ["js"],
      ts: ["typescript"],
      typescript: ["ts"],
      node: ["node.js", "nodejs"],
      "node.js": ["node", "nodejs"],
      nodejs: ["node", "node.js"],
      golang: ["go"],
      go: ["golang"],
      postgres: ["postgresql"],
      postgresql: ["postgres"],
      nextjs: ["next.js"],
      "next.js": ["nextjs"],
      ml: ["machine learning"],
      "machine learning": ["ml"],
      ai: ["artificial intelligence"],
    };

    function skillsEqual(a: string, b: string): boolean {
      if (a === b) return true;
      if ((SKILL_SYNONYMS[a] || []).includes(b)) return true;
      if ((SKILL_SYNONYMS[b] || []).includes(a)) return true;
      return false;
    }

    for (const skill of pageSkills) {
      if (vaultSkills.some((vs) => skillsEqual(vs, skill))) {
        matched.push({ label: skill });
      } else {
        missingKeywords.push({ label: skill });
      }
    }

    const vaultYears = parseNumeric(vault.jobs.yearsExperience);
    if (scraped.yearsRequired !== undefined) {
      if (vaultYears === undefined) {
        missingKeywords.push({
          label: `${scraped.yearsRequired}+ years experience`,
          detail: "Add years of experience to your Vault",
        });
      } else if (vaultYears < scraped.yearsRequired) {
        redFlags.push({
          label: `Requires ${scraped.yearsRequired}+ years`,
          detail: `Your profile shows ${vaultYears} years`,
        });
      } else {
        matched.push({
          label: `${vaultYears} years experience meets ${scraped.yearsRequired}+`,
        });
      }
    }

    const vaultSalary = parseNumeric(vault.jobs.targetSalary);
    if (scraped.salary?.max !== undefined && vaultSalary !== undefined) {
      if (vaultSalary > scraped.salary.max) {
        redFlags.push({
          label: "Salary below your target",
          detail: `Listing tops out at ${scraped.salary.raw}, you target $${vaultSalary.toLocaleString()}`,
        });
      } else {
        matched.push({
          label: `Salary ${scraped.salary.raw} meets your target`,
        });
      }
    }

    if (
      (scraped.requiresUSAuth || scraped.noVisaSponsorship) &&
      vault.jobs.workAuthorization === "visa_required"
    ) {
      redFlags.push({
        label: "Requires US work authorization",
        detail: "You need visa sponsorship",
      });
    } else if (
      (scraped.requiresUSAuth || scraped.noVisaSponsorship) &&
      (vault.jobs.workAuthorization === "citizen" ||
        vault.jobs.workAuthorization === "permanent_resident")
    ) {
      matched.push({ label: "Work authorization satisfied" });
    }
  } else if (scraped.category === "rentals") {
    const vaultIncome = parseNumeric(vault.rentals.annualIncome);
    const vaultCredit = parseNumeric(vault.rentals.creditScore);

    if (scraped.rent && scraped.incomeMultiple && vaultIncome !== undefined) {
      const monthlyIncome = vaultIncome / 12;
      const required = scraped.rent.amount * scraped.incomeMultiple;
      if (monthlyIncome < required) {
        redFlags.push({
          label: `Income below ${scraped.incomeMultiple}× rent requirement`,
          detail: `Need $${Math.round(required).toLocaleString()}/mo, you have ~$${Math.round(monthlyIncome).toLocaleString()}/mo`,
        });
      } else {
        matched.push({
          label: `Income meets ${scraped.incomeMultiple}× rent`,
        });
      }
    } else if (scraped.rent && scraped.incomeMultiple && vaultIncome === undefined) {
      missingKeywords.push({
        label: `Income proof (${scraped.incomeMultiple}× rent)`,
        detail: "Add annual income to your Vault",
      });
    }

    if (scraped.minCreditScore !== undefined) {
      if (vaultCredit === undefined) {
        missingKeywords.push({
          label: `Credit score (min ${scraped.minCreditScore})`,
        });
      } else if (vaultCredit < scraped.minCreditScore) {
        redFlags.push({
          label: `Credit below required ${scraped.minCreditScore}`,
          detail: `Your credit score is ${vaultCredit}`,
        });
      } else {
        matched.push({
          label: `Credit ${vaultCredit} meets ${scraped.minCreditScore}+`,
        });
      }
    }

    if (scraped.petsAllowed === false && vault.rentals.hasPets === "yes") {
      redFlags.push({
        label: "No pets allowed",
        detail: vault.rentals.petDetails
          ? `You have: ${vault.rentals.petDetails}`
          : "Your profile lists pets",
      });
    } else if (scraped.petsAllowed === true && vault.rentals.hasPets === "yes") {
      matched.push({ label: "Pets welcome" });
    }
  } else if (scraped.category === "startups") {
    if (scraped.vcStages && scraped.vcStages.length > 0) {
      if (vault.startups.stage && scraped.vcStages.includes(vault.startups.stage)) {
        matched.push({
          label: `Investor funds ${vault.startups.stage.replace("_", " ")}`,
        });
      } else if (vault.startups.stage) {
        redFlags.push({
          label: "Stage mismatch",
          detail: `Investor focuses on ${scraped.vcStages.join(", ")}, you are ${vault.startups.stage}`,
        });
      } else {
        missingKeywords.push({
          label: `Stage (investor wants ${scraped.vcStages.join(", ")})`,
        });
      }
    }

    if (scraped.vcCheckSize && (vault.startups.arr || vault.startups.mrr)) {
      matched.push({
        label: `Check size ${scraped.vcCheckSize.raw}`,
      });
    }

    if (scraped.vcSectors && scraped.vcSectors.length > 0 && vault.startups.industry) {
      const industryLower = vault.startups.industry.toLowerCase();
      const overlap = scraped.vcSectors.find((s) =>
        industryLower.includes(s.toLowerCase()),
      );
      if (overlap) {
        matched.push({ label: `Industry fit: ${overlap}` });
      } else {
        missingKeywords.push({
          label: `Sector focus: ${scraped.vcSectors.join(", ")}`,
        });
      }
    }
  }

  // ---- Score calculation ----
  let score = 60; // neutral baseline
  score += matched.length * 8;
  score -= missingKeywords.length * 5;
  score -= redFlags.length * 22;
  if (matched.length === 0 && missingKeywords.length === 0 && redFlags.length === 0) {
    score = 50; // no signals — show as undetermined-ish
  }
  score = clamp(Math.round(score), 0, 100);

  return {
    score,
    category: scraped.category,
    matched,
    missingKeywords,
    redFlags,
  };
}
