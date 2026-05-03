import type { ScrapedPage, PageCategory } from "@/lib/page-analysis";
import {
  extractIncomeMultiple,
  extractMinCredit,
  extractNoVisaSponsorship,
  extractPetsAllowed,
  extractRemote,
  extractRent,
  extractRequiresUSAuth,
  extractSalary,
  extractSkills,
  extractVcCheckSize,
  extractVcStages,
  extractYearsRequired,
} from "@/lib/page-analysis";
import {
  findBestQAMatch,
  loadCustomQA,
  watchCustomQA,
  type CustomQA,
} from "@/lib/customQA";
import {
  isHostBlacklisted,
  loadPrivacySettings,
  watchPrivacySettings,
  type PrivacySettings,
  type SensitiveCategory,
} from "@/lib/privacy";
import {
  DEFAULT_DEALBREAKERS,
  evaluateDealbreakers as evaluateDealbreakersPure,
  describeViolations,
  loadDealbreakers,
  watchDealbreakers,
  type Dealbreakers,
} from "@/lib/dealbreakers";
import {
  detectSuccessState,
  extractConfirmationNumber,
  pendingKey,
  confirmedKey,
  PENDING_TTL_MS,
  type PendingConfirmation,
} from "@/lib/post-submission";
import {
  detectProgress,
  progressEqual,
  type ProgressInfo,
} from "@/lib/progress-detection";

(() => {
  const W = window as unknown as { __uvContentLoaded?: boolean };
  if (W.__uvContentLoaded) return;
  W.__uvContentLoaded = true;

  const STORAGE_KEY = "universal_vault_data";
  const PROCESSED_ATTR = "data-uv-processed";
  const BUTTON_ID = "uv-autofill-button";
  const STYLE_ID = "uv-autofill-style";

  type Category = "jobs" | "rentals" | "startups" | "freelance";

  interface VaultData {
    jobs: Record<string, string>;
    rentals: Record<string, string>;
    startups: Record<string, string>;
    freelance: Record<string, string>;
  }

  interface FieldPattern {
    category: Category;
    field: string;
    label: string;
    patterns: RegExp[];
    inputTypes?: string[];
  }

  const FIELD_PATTERNS: FieldPattern[] = [
    // -------- Identity (shared across categories) --------
    {
      category: "jobs",
      field: "fullName",
      label: "Full Name",
      patterns: [
        /\b(full[\s_-]?name|your[\s_-]?name|applicant[\s_-]?name|legal[\s_-]?name|candidate[\s_-]?name)\b/i,
        /^name$/i,
        /\bfname.*lname\b/i,
      ],
    },
    {
      category: "jobs",
      field: "email",
      label: "Email",
      patterns: [/\b(e[\s_-]?mail|email[\s_-]?address)\b/i],
      inputTypes: ["email", "text"],
    },
    {
      category: "jobs",
      field: "resumeLink",
      label: "Resume Link",
      patterns: [
        /\b(resume|cv)[\s_-]?(url|link|location)\b/i,
        /\blink[\s_-]?to[\s_-]?resume\b/i,
        /\bresume$/i,
        /\bcv$/i,
      ],
    },
    {
      category: "jobs",
      field: "linkedinUrl",
      label: "LinkedIn",
      patterns: [/linked[\s_-]?in/i],
    },
    {
      category: "jobs",
      field: "portfolioUrl",
      label: "Portfolio",
      patterns: [
        /\bportfolio\b/i,
        /\bpersonal[\s_-]?(site|website|page|url)\b/i,
        /\bweb[\s_-]?site\b/i,
      ],
    },
    {
      category: "jobs",
      field: "targetSalary",
      label: "Target Salary",
      patterns: [
        /\b(target|expected|desired|preferred)[\s_-]?(salary|compensation|pay)\b/i,
        /\bsalary[\s_-]?(expectation|requirement|range)\b/i,
        /\bcompensation\b/i,
      ],
    },
    {
      category: "jobs",
      field: "yearsExperience",
      label: "Years of Experience",
      patterns: [
        /\byears?[\s_-]?of[\s_-]?experience\b/i,
        /\byears?[\s_-]?experience\b/i,
        /\byoe\b/i,
      ],
    },
    {
      category: "jobs",
      field: "preferredLocations",
      label: "Preferred Locations",
      patterns: [
        /\b(preferred|desired)[\s_-]?location/i,
        /\blocation[\s_-]?preference/i,
        /\bwhere[\s_-]?(do[\s_-]?you[\s_-]?)?want[\s_-]?to[\s_-]?work\b/i,
      ],
    },
    {
      category: "jobs",
      field: "skills",
      label: "Skills",
      patterns: [
        /\b(top[\s_-]?)?skills?\b/i,
        /\btechnologies\b/i,
        /\bexpertise\b/i,
      ],
    },
    {
      category: "jobs",
      field: "workAuthorization",
      label: "Work Authorization",
      patterns: [
        /\bwork[\s_-]?authoriz/i,
        /\bauthoriz.*(work|employment)/i,
        /\bvisa[\s_-]?(status|sponsor)/i,
        /\bsponsorship\b/i,
      ],
    },

    // -------- Rentals --------
    {
      category: "rentals",
      field: "phone",
      label: "Phone",
      patterns: [
        /\b(phone|mobile|cell)[\s_-]?(number|num|#)?\b/i,
        /\btel(ephone)?\b/i,
      ],
      inputTypes: ["tel", "text"],
    },
    {
      category: "rentals",
      field: "annualIncome",
      label: "Annual Income",
      patterns: [
        /\b(annual|yearly|gross|monthly)[\s_-]?income\b/i,
        /^income$/i,
        /\bhousehold[\s_-]?income\b/i,
      ],
    },
    {
      category: "rentals",
      field: "creditScore",
      label: "Credit Score",
      patterns: [/\bcredit[\s_-]?score\b/i, /\bfico\b/i],
    },
    {
      category: "rentals",
      field: "employmentStatus",
      label: "Employment Status",
      patterns: [
        /\bemployment[\s_-]?(status|type)\b/i,
        /\bcurrently[\s_-]?employed\b/i,
        /\bemployment$/i,
      ],
    },
    {
      category: "rentals",
      field: "currentEmployer",
      label: "Current Employer",
      patterns: [
        /\b(current|present)[\s_-]?employer\b/i,
        /\bemployer[\s_-]?(name)?\b/i,
        /\bcompany[\s_-]?name\b/i,
        /\bplace[\s_-]?of[\s_-]?employment\b/i,
      ],
    },
    {
      category: "rentals",
      field: "moveInDate",
      label: "Move-in Date",
      patterns: [
        /\bmove[\s_-]?in[\s_-]?date\b/i,
        /\bdesired[\s_-]?move[\s_-]?in\b/i,
        /\bstart[\s_-]?date\b/i,
        /\boccupancy[\s_-]?date\b/i,
      ],
      inputTypes: ["date", "text"],
    },
    {
      category: "rentals",
      field: "preferredCity",
      label: "Preferred City",
      patterns: [
        /\b(preferred|desired)[\s_-]?city\b/i,
        /\bcity\b/i,
        /\bneighborhood\b/i,
      ],
    },

    // -------- Startups --------
    {
      category: "startups",
      field: "founderName",
      label: "Founder Name",
      patterns: [
        /\bfounder[\s_-]?(name|full[\s_-]?name)?\b/i,
        /\bceo[\s_-]?name\b/i,
        /\bprimary[\s_-]?contact\b/i,
      ],
    },
    {
      category: "startups",
      field: "companyName",
      label: "Company Name",
      patterns: [
        /\b(company|startup|business)[\s_-]?name\b/i,
        /\borganization[\s_-]?name\b/i,
      ],
    },
    {
      category: "startups",
      field: "oneLiner",
      label: "One-liner",
      patterns: [
        /\bone[\s_-]?liner\b/i,
        /\b(short|brief)[\s_-]?description\b/i,
        /\belevator[\s_-]?pitch\b/i,
        /\btagline\b/i,
        /\bwhat[\s_-]?(do[\s_-]?you[\s_-]?do|does[\s_-]?your[\s_-]?company[\s_-]?do)\b/i,
      ],
    },
    {
      category: "startups",
      field: "industry",
      label: "Industry",
      patterns: [
        /\b(industry|sector|vertical|category|market)\b/i,
      ],
    },
    {
      category: "startups",
      field: "stage",
      label: "Stage",
      patterns: [
        /\b(funding|company)[\s_-]?stage\b/i,
        /\bround\b/i,
        /^stage$/i,
      ],
    },
    {
      category: "startups",
      field: "mrr",
      label: "MRR",
      patterns: [
        /\bmrr\b/i,
        /\bmonthly[\s_-]?recurring[\s_-]?revenue\b/i,
      ],
    },
    {
      category: "startups",
      field: "arr",
      label: "ARR",
      patterns: [
        /\barr\b/i,
        /\bannual[\s_-]?recurring[\s_-]?revenue\b/i,
        /\bannual[\s_-]?revenue\b/i,
      ],
    },
    {
      category: "startups",
      field: "teamSize",
      label: "Team Size",
      patterns: [
        /\b(team|company|employee|headcount)[\s_-]?size\b/i,
        /\bnumber[\s_-]?of[\s_-]?(employees|team[\s_-]?members)\b/i,
        /\bemployees?$/i,
      ],
    },
    {
      category: "startups",
      field: "pitchDeckUrl",
      label: "Pitch Deck",
      patterns: [
        /\bpitch[\s_-]?deck\b/i,
        /\bdeck[\s_-]?(url|link)\b/i,
        /\bpresentation[\s_-]?(url|link)\b/i,
      ],
    },
    {
      category: "startups",
      field: "websiteUrl",
      label: "Website",
      patterns: [
        /\b(website|web[\s_-]?site|homepage|company[\s_-]?url)\b/i,
        /^url$/i,
      ],
      inputTypes: ["url", "text"],
    },

    // -------- Freelance --------
    {
      category: "freelance",
      field: "primaryService",
      label: "Primary Service",
      patterns: [
        /\b(primary|main)[\s_-]?service\b/i,
        /\bservice[\s_-]?offered\b/i,
        /\bspecialt(y|ies)\b/i,
        /\bprofession\b/i,
      ],
    },
    {
      category: "freelance",
      field: "hourlyRate",
      label: "Hourly Rate",
      patterns: [
        /\bhourly[\s_-]?rate\b/i,
        /\brate[\s_-]?per[\s_-]?hour\b/i,
        /\bper[\s_-]?hour\b/i,
        /\b\$\/hr\b/i,
      ],
    },
    {
      category: "freelance",
      field: "weeklyAvailability",
      label: "Weekly Availability",
      patterns: [
        /\bhours[\s_-]?per[\s_-]?week\b/i,
        /\bweekly[\s_-]?availability\b/i,
        /\bavailability[\s_-]?\(hours\)\b/i,
      ],
    },
    {
      category: "freelance",
      field: "preferredProjects",
      label: "Preferred Projects",
      patterns: [
        /\bpreferred[\s_-]?project/i,
        /\bproject[\s_-]?type/i,
        /\btypes?[\s_-]?of[\s_-]?work\b/i,
      ],
    },
    {
      category: "freelance",
      field: "timezone",
      label: "Timezone",
      patterns: [/\btime[\s_-]?zone\b/i, /\btz\b/i],
    },
  ];

  const OPEN_ENDED_PATTERNS: RegExp[] = [
    /\bcover[\s_-]?letter\b/i,
    /\bwhy[\s\S]{0,40}(good[\s_-]?fit|hire[\s_-]?you|interested|join|want[\s_-]?to[\s_-]?work)/i,
    /\bwhy[\s_-]?(this[\s_-]?)?(company|role|position|us|team)\b/i,
    /\belevator[\s_-]?pitch\b/i,
    /\btell[\s_-]?us[\s_-]?about[\s_-]?yourself\b/i,
    /\bpersonal[\s_-]?statement\b/i,
    /\bmotivation\b/i,
    /\bwhat[\s_-]?makes[\s_-]?you\b/i,
    /\bshort[\s_-]?bio\b/i,
    /\babout[\s_-]?yourself\b/i,
    /\badditional[\s_-]?information\b/i,
    /\b(your[\s_-]?)?statement[\s_-]?of[\s_-]?(purpose|interest)\b/i,
    /\bintroduce[\s_-]?yourself\b/i,
  ];

  const AI_BUTTON_DEFAULT_HTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 3l1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3z"/>
      <path d="M19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8L19 14z"/>
    </svg>
    <span>AI Generate</span>
  `;

  let vault: VaultData | null = null;
  let activeInput: HTMLInputElement | HTMLTextAreaElement | null = null;
  let activeMatch: FieldPattern | null = null;
  let activeValue: string | null = null;
  let buttonEl: HTMLButtonElement | null = null;
  let labelEl: HTMLSpanElement | null = null;
  let containerEl: HTMLDivElement | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  // Privacy & Security state. `extensionDisabled` is set true when the
  // current host matches the user's domain blacklist — every entry point
  // (scanPage, processInput, autoFillAllMatched, AI button) checks it and
  // bails out so we do nothing on banking/medical/etc. sites the user has
  // marked off-limits. `excludedSensitive` is the per-category opt-out
  // (SSN, demographics) — those fields are detected but skipped.
  let extensionDisabled = false;
  let excludedSensitive: Set<SensitiveCategory> = new Set();
  // Until the first applyPrivacy() resolves we don't know whether the host
  // is blacklisted. Bias toward OFF in that window so message handlers
  // and submission listeners (registered at module load, before init()
  // resolves) can't accidentally act on a blacklisted host.
  let privacyLoaded = false;

  /** True when the extension must NOT act on this input — either because
   *  the whole host is blacklisted, the privacy state hasn't loaded yet,
   *  or the input is in a sensitive category the user has opted out of.
   *  Centralized so every UI entry point (button, AI, ghost, click,
   *  message, submit telemetry) can check the same predicate. */
  function isPrivacyBlockedForInput(
    input: HTMLInputElement | HTMLTextAreaElement | null,
  ): boolean {
    if (!privacyLoaded) return true;
    if (extensionDisabled) return true;
    if (!input) return false;
    const sens = getSensitiveCategory(input);
    return sens !== null && excludedSensitive.has(sens);
  }

  // Patterns that recognize sensitive question labels regardless of which
  // vault category they appear in. These are checked BEFORE the regular
  // FIELD_PATTERNS match so an opted-out user never sees a button, ghost
  // suggestion, or AI prompt for an SSN / demographic field even if a
  // generic "name"-like pattern would otherwise have matched.
  const SENSITIVE_PATTERNS: Array<{
    category: SensitiveCategory;
    patterns: RegExp[];
  }> = [
    {
      category: "ssn",
      patterns: [
        /\bsocial[\s_-]?security\b/i,
        /\bssn\b/i,
        /\bsoc\.?[\s_-]?sec\b/i,
        /\btax[\s_-]?(id|identification)\b/i,
        /\bitin\b/i,
      ],
    },
    {
      category: "demographics",
      patterns: [
        /\b(eeo|eeoc)\b/i,
        /\bequal[\s_-]?employment\b/i,
        /\bequal[\s_-]?opportunity\b/i,
        // `latin[oa]` (no `?`) so "Latin America" placeholders don't
        // false-positive — only "latina"/"latino"/"latinx" do.
        /\b(race|ethnicity|ethnic[\s_-]?origin|hispanic|latin[oax])\b/i,
        /\bgender(?:[\s_-]?identity)?\b/i,
        /\bpronouns?\b/i,
        /\bsexual[\s_-]?orientation\b/i,
        /\bveteran(?:[\s_-]?status)?\b/i,
        /\bdisabilit(y|ies|ied)\b/i,
        /\bdemographic/i,
        /\bself[\s_-]?identif/i,
        /\btransgender\b/i,
        /\bnative[\s_-]?american\b/i,
      ],
    },
  ];

  // Ghost-text autocomplete: a single shared overlay floats above the
  // focused input and renders the suggested vault value as gray "ghost"
  // text after the prefix the user has already typed. Tab accepts; Esc
  // dismisses for that input until next focus.
  //
  // The overlay lives inside a CLOSED shadow root attached to a stub host
  // we append to documentElement. Page scripts can still see the empty
  // host div, but `host.shadowRoot` returns null for a closed root, so the
  // suggested vault value is NOT readable from page JS via DOM traversal.
  // Without this, a malicious site could harvest vault values just by
  // focusing matched inputs and querying our overlay's textContent.
  let ghostHostEl: HTMLDivElement | null = null;
  let ghostEl: HTMLDivElement | null = null;
  let ghostTypedEl: HTMLSpanElement | null = null;
  let ghostSuggestEl: HTMLSpanElement | null = null;
  let ghostInput: HTMLInputElement | HTMLTextAreaElement | null = null;
  let ghostValue = "";
  const ghostSuppressed = new WeakSet<Element>();

  let aiContainerEl: HTMLDivElement | null = null;
  let aiButtonEl: HTMLButtonElement | null = null;
  let aiActiveInput: HTMLTextAreaElement | null = null;
  let aiHideTimer: ReturnType<typeof setTimeout> | null = null;
  let aiPort: chrome.runtime.Port | null = null;
  let aiStreaming = false;

  function injectStyles(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .uv-autofill-container {
        position: fixed;
        z-index: 2147483646;
        display: none;
        align-items: center;
        gap: 4px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        pointer-events: none;
      }
      .uv-autofill-container[data-visible="true"] {
        display: inline-flex;
      }
      .uv-autofill-button {
        all: unset;
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 8px;
        height: 22px;
        font-size: 11px;
        font-weight: 600;
        line-height: 1;
        color: #ffffff;
        background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
        border-radius: 6px;
        box-shadow: 0 2px 6px rgba(99, 102, 241, 0.35), 0 0 0 1px rgba(255,255,255,0.1) inset;
        cursor: pointer;
        pointer-events: auto;
        transition: transform 120ms ease, box-shadow 120ms ease, opacity 120ms ease;
        white-space: nowrap;
        letter-spacing: 0.01em;
      }
      .uv-autofill-button:hover {
        transform: translateY(-1px);
        box-shadow: 0 4px 12px rgba(99, 102, 241, 0.45), 0 0 0 1px rgba(255,255,255,0.15) inset;
      }
      .uv-autofill-button:active {
        transform: translateY(0);
      }
      .uv-autofill-button svg {
        width: 10px;
        height: 10px;
        flex-shrink: 0;
      }
      .uv-autofill-label {
        display: inline-flex;
        align-items: center;
        height: 22px;
        padding: 0 8px;
        font-size: 10px;
        font-weight: 500;
        color: #4b5563;
        background: #ffffff;
        border-radius: 6px;
        box-shadow: 0 1px 3px rgba(0,0,0,0.12), 0 0 0 1px rgba(0,0,0,0.05);
        pointer-events: none;
        white-space: nowrap;
        letter-spacing: 0.02em;
      }
      .uv-ai-container {
        position: fixed;
        z-index: 2147483646;
        display: none;
        align-items: center;
        gap: 4px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        pointer-events: none;
      }
      .uv-ai-container[data-visible="true"] {
        display: inline-flex;
      }
      .uv-ai-button {
        all: unset;
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 5px 10px;
        height: 24px;
        font-size: 11px;
        font-weight: 600;
        line-height: 1;
        color: #ffffff;
        background: linear-gradient(135deg, #0ea5e9 0%, #6366f1 60%, #a855f7 100%);
        border-radius: 6px;
        box-shadow: 0 2px 8px rgba(99, 102, 241, 0.4), 0 0 0 1px rgba(255,255,255,0.12) inset;
        cursor: pointer;
        pointer-events: auto;
        transition: transform 120ms ease, box-shadow 120ms ease, opacity 120ms ease;
        white-space: nowrap;
        letter-spacing: 0.01em;
      }
      .uv-ai-button:hover {
        transform: translateY(-1px);
        box-shadow: 0 4px 14px rgba(99, 102, 241, 0.5), 0 0 0 1px rgba(255,255,255,0.18) inset;
      }
      .uv-ai-button:active {
        transform: translateY(0);
      }
      .uv-ai-button[data-busy="true"] {
        opacity: 0.85;
        cursor: progress;
      }
      .uv-ai-button svg {
        width: 12px;
        height: 12px;
        flex-shrink: 0;
      }
      .uv-ai-button[data-busy="true"] svg {
        animation: uv-spin 1s linear infinite;
      }
      @keyframes uv-spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function buildButton(): void {
    if (containerEl) return;

    containerEl = document.createElement("div");
    containerEl.id = BUTTON_ID;
    containerEl.className = "uv-autofill-container";

    buttonEl = document.createElement("button");
    buttonEl.type = "button";
    buttonEl.className = "uv-autofill-button";
    buttonEl.setAttribute("aria-label", "Autofill this field");
    buttonEl.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
      <span>Autofill</span>
    `;

    labelEl = document.createElement("span");
    labelEl.className = "uv-autofill-label";

    containerEl.appendChild(buttonEl);
    containerEl.appendChild(labelEl);

    buttonEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    buttonEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeInput && activeValue !== null) {
        // Type the active field first, then enqueue the rest of the
        // matched fields. The queue serializes them so they fill one
        // at a time — bulk parallel typing would defeat the
        // anti-bot purpose of the simulator.
        setAutoFillFlag(true);
        enqueueAutoFill(activeInput, activeValue);
        autoFillAllMatched();
        // Mirror the TRIGGER_AUTOFILL handler — once the simulator
        // drains, scan for empty required fields so the user gets the
        // same "N fields require your manual input" warning whether
        // they kicked off autofill from the in-page button or the
        // popup keyboard shortcut. Top frame only to avoid stacking
        // toasts when the same form is reachable from a parent doc.
        if (window.top === window) scheduleRequiredFieldValidation();
        flashSuccess();
      }
    });

    containerEl.addEventListener("mouseenter", cancelHide);
    containerEl.addEventListener("mouseleave", scheduleHide);

    document.documentElement.appendChild(containerEl);
  }

  function buildAiButton(): void {
    if (aiContainerEl) return;

    aiContainerEl = document.createElement("div");
    aiContainerEl.className = "uv-ai-container";

    aiButtonEl = document.createElement("button");
    aiButtonEl.type = "button";
    aiButtonEl.className = "uv-ai-button";
    aiButtonEl.setAttribute("aria-label", "Generate AI response for this field");
    aiButtonEl.innerHTML = AI_BUTTON_DEFAULT_HTML;

    aiContainerEl.appendChild(aiButtonEl);

    aiButtonEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    aiButtonEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!aiActiveInput || aiStreaming) return;
      startAiGeneration(aiActiveInput);
    });

    aiContainerEl.addEventListener("mouseenter", cancelAiHide);
    aiContainerEl.addEventListener("mouseleave", scheduleAiHide);

    document.documentElement.appendChild(aiContainerEl);
  }

  function flashSuccess(): void {
    if (!buttonEl) return;
    const original = buttonEl.innerHTML;
    buttonEl.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
      <span>Filled</span>
    `;
    buttonEl.style.background = "linear-gradient(135deg, #10b981 0%, #059669 100%)";
    setTimeout(() => {
      if (!buttonEl) return;
      buttonEl.innerHTML = original;
      buttonEl.style.background = "";
    }, 1000);
  }

  /** Set `value` via the prototype setter without dispatching events.
   *  Required for React/Vue/Workday controlled inputs — assigning to
   *  `input.value` directly is silently ignored when there's a synthetic
   *  setter on the instance. The typing simulator dispatches its own
   *  keyboard + input events between calls; pure event-free assignment
   *  is exposed so we can advance the buffer one character at a time. */
  function setRawValue(
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string,
  ): void {
    const proto =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor?.set) {
      descriptor.set.call(input, value);
    } else {
      input.value = value;
    }
  }

  /** Instant value set + input/change dispatch. Used only for AI
   *  streaming (which is already chunked and visible to the user) and
   *  for clearing the field before AI generation starts. All ordinary
   *  autofill paths now go through `typeIntoField` so anti-bot systems
   *  see human-cadence keystrokes. */
  function setNativeValue(
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string,
  ): void {
    setRawValue(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // -------------------------------------------------------------------------
  // Human-typing simulator
  // -------------------------------------------------------------------------
  //
  // Modern application portals (Workday, Greenhouse, banking onboarding)
  // run timing-based bot detection that flags an input which jumps from
  // "" to a 30-character string in a single tick. We replace the
  // instant-set autofill path with per-character emission at human
  // cadence — 50–150 ms randomized between keystrokes — and dispatch
  // the full keyboard-event sequence (keydown → keypress → beforeinput
  // → input → keyup) plus a single final `change` event on completion.
  //
  // All autofill call sites enqueue through `enqueueAutoFill`, which
  // serializes typing across fields so two fields never interleave
  // keystrokes mid-flight (a real user types one field at a time).

  const typingControllers = new WeakMap<
    HTMLInputElement | HTMLTextAreaElement,
    AbortController
  >();

  /** Master kill-switch for ALL in-flight typing. We rebuild this when
   *  the extension is re-enabled so subsequent typing tasks aren't born
   *  pre-aborted. Calling `abortAllTyping()` immediately stops every
   *  active simulator and cancels every queued task — used when the
   *  user blacklists the host mid-flight. */
  let typingMasterController = new AbortController();

  function abortAllTyping(): void {
    try {
      typingMasterController.abort();
    } catch {
      // ignore
    }
    typingMasterController = new AbortController();
    // Drop the queue so pending tasks scheduled before the abort
    // don't run on the new controller.
    autoFillQueue = Promise.resolve();
  }

  /** Sequential typing queue. Every autofill — button click, multi-page
   *  silent fill, ghost-accept, custom-QA, bulk fill — appends here so
   *  fields type one after another rather than in parallel. */
  let autoFillQueue: Promise<void> = Promise.resolve();

  // Anti-bot evasion is most valuable on the first ~40 characters of a
  // value (the part timing models actually score). Past that, capping
  // per-char delay keeps multi-paragraph cover letters or long URLs
  // from blocking the queue for minutes — a single field in custom QA
  // could otherwise hold up every other field on a 30-input page.
  const TYPING_HUMAN_CADENCE_CHARS = 40;
  const TYPING_FAST_DELAY_MS = 5;

  function randomTypingDelay(charIndex: number): number {
    if (charIndex >= TYPING_HUMAN_CADENCE_CHARS) return TYPING_FAST_DELAY_MS;
    // Inclusive 50, exclusive 150 — spec was "between 50 and 150 ms".
    return 50 + Math.random() * 100;
  }

  function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("aborted", "AbortError"));
        return;
      }
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException("aborted", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  /** Type `value` into `input` one character at a time with randomized
   *  human-cadence delays. Returns true when typing completed in full,
   *  false when it was aborted (user typed manually, blurred the field,
   *  the element was disconnected, or another typing op replaced this
   *  one). The `startFromCurrent` option preserves whatever the user
   *  has already typed and only types the remaining suffix — used by
   *  ghost-text Tab-accept. */
  async function typeIntoField(
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string,
    opts: { startFromCurrent?: boolean } = {},
  ): Promise<boolean> {
    if (!value) return false;
    if (!input.isConnected) return false;

    // Cancel any in-flight typing on this element so a re-trigger
    // doesn't double-emit keystrokes.
    typingControllers.get(input)?.abort();

    let prefix = "";
    let toType = value;
    const current = input.value || "";
    if (opts.startFromCurrent && value.startsWith(current)) {
      prefix = current;
      toType = value.slice(current.length);
    } else {
      // Replace mode: clear the buffer silently before typing. Apps
      // that diff state on `input` events will see the clear-then-type
      // sequence as a normal user edit.
      setRawValue(input, "");
    }
    if (toType.length === 0) {
      // Nothing to type — but we still want listeners to see a `change`
      // so downstream validators (e.g. enable a submit button) settle.
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    const controller = new AbortController();
    typingControllers.set(input, controller);

    // Combine three abort sources into one signal: per-field controller
    // (user keydown/blur), master controller (privacy flip / extension
    // disable), and disconnection of the element. Any one trips the
    // sleep loop in the next iteration.
    const master = typingMasterController;
    const onMasterAbort = () => controller.abort();
    if (master.signal.aborted) controller.abort();
    else master.signal.addEventListener("abort", onMasterAbort, { once: true });
    const signal = controller.signal;

    // Abort the simulator the moment the user takes over. We listen
    // ONLY for trusted events so our own synthetic keydowns don't
    // self-abort. Blur also aborts — most users tab away from a field
    // they've decided to fill themselves.
    const onUserKey = (e: KeyboardEvent) => {
      if (e.isTrusted) controller.abort();
    };
    const onBlur = () => controller.abort();
    input.addEventListener("keydown", onUserKey, true);
    input.addEventListener("blur", onBlur, true);

    let buffer = prefix;
    setRawValue(input, buffer);

    try {
      for (let i = 0; i < toType.length; i++) {
        await abortableSleep(randomTypingDelay(i), signal);
        if (!input.isConnected) return false;
        // Privacy may have flipped between iterations even without the
        // master signal firing (defensive double-check).
        if (extensionDisabled) return false;

        const char = toType[i];
        const keyInit: KeyboardEventInit = {
          key: char,
          bubbles: true,
          cancelable: true,
        };
        input.dispatchEvent(new KeyboardEvent("keydown", keyInit));
        input.dispatchEvent(new KeyboardEvent("keypress", keyInit));
        try {
          input.dispatchEvent(
            new InputEvent("beforeinput", {
              data: char,
              inputType: "insertText",
              bubbles: true,
              cancelable: true,
            }),
          );
        } catch {
          // Older engines without InputEvent — fall through.
        }
        buffer = buffer + char;
        setRawValue(input, buffer);
        try {
          input.selectionStart = input.selectionEnd = buffer.length;
        } catch {
          // Some input types (e.g. email/number) reject programmatic
          // selection — non-fatal, keep going.
        }
        try {
          input.dispatchEvent(
            new InputEvent("input", {
              data: char,
              inputType: "insertText",
              bubbles: true,
            }),
          );
        } catch {
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        input.dispatchEvent(new KeyboardEvent("keyup", keyInit));
      }
      // Single change event at the end — matches the real-user pattern
      // (change fires on blur after typing, not on every keystroke).
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    } catch {
      // AbortError — user took over or the element was reset.
      return false;
    } finally {
      input.removeEventListener("keydown", onUserKey, true);
      input.removeEventListener("blur", onBlur, true);
      master.signal.removeEventListener("abort", onMasterAbort);
      if (typingControllers.get(input) === controller) {
        typingControllers.delete(input);
      }
    }
  }

  /** Append a typing task to the global autofill queue. The task
   *  re-checks every privacy/state precondition AT RUN TIME — not at
   *  enqueue time — because the queue may run seconds later and the
   *  user could have toggled extension state, or another step in the
   *  queue might have already filled this field. */
  function enqueueAutoFill(
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string,
    opts: { startFromCurrent?: boolean } = {},
  ): void {
    autoFillQueue = autoFillQueue
      .then(async () => {
        if (!input.isConnected) return;
        if (extensionDisabled) return;
        // Hard-block at the single autofill chokepoint: anything the
        // user enqueued before the dealbreaker check resolved (or
        // before an SPA route change tripped the block) must NOT
        // execute against a job page that violates their preferences.
        if (dealbreakerBlocked) return;
        const sens = getSensitiveCategory(input);
        if (sens && excludedSensitive.has(sens)) return;
        // Don't trample a value the user (or an earlier queue task)
        // already put in. startFromCurrent is the exception — it WANTS
        // to extend whatever's currently there.
        if (!opts.startFromCurrent && input.value) return;
        const ok = await typeIntoField(input, value, opts);
        if (ok) markFilled(input);
      })
      .catch(() => undefined);
  }

  function getInputSignals(
    input: HTMLInputElement | HTMLTextAreaElement,
  ): string {
    const parts: string[] = [];
    if (input.id) parts.push(input.id);
    if (input.name) parts.push(input.name);
    const aria = input.getAttribute("aria-label");
    if (aria) parts.push(aria);
    const ariaLabelledBy = input.getAttribute("aria-labelledby");
    if (input.placeholder) parts.push(input.placeholder);
    const root = input.getRootNode() as Document | ShadowRoot;
    const rootGetById =
      typeof (root as Document | ShadowRoot).getElementById === "function"
        ? (root as Document | ShadowRoot).getElementById.bind(
            root as Document | ShadowRoot,
          )
        : null;
    if (ariaLabelledBy && rootGetById) {
      ariaLabelledBy.split(/\s+/).forEach((id) => {
        const el = rootGetById(id);
        if (el?.textContent) parts.push(el.textContent);
      });
    }
    if (input.id) {
      try {
        const label = (root as ParentNode).querySelector(
          `label[for="${CSS.escape(input.id)}"]`,
        );
        if (label?.textContent) parts.push(label.textContent);
      } catch {
        // ignore
      }
    }
    const parentLabel = input.closest("label");
    if (parentLabel?.textContent) {
      parts.push(parentLabel.textContent);
    }
    const dataTestId = input.getAttribute("data-testid");
    if (dataTestId) parts.push(dataTestId);
    const autocomplete = input.getAttribute("autocomplete");
    if (autocomplete) parts.push(autocomplete);
    return parts.join(" | ").replace(/\s+/g, " ").toLowerCase();
  }

  function matchInputToField(
    input: HTMLInputElement | HTMLTextAreaElement,
  ): FieldPattern | null {
    const signals = getInputSignals(input);
    if (!signals) return null;

    const inputType =
      input instanceof HTMLInputElement ? input.type.toLowerCase() : "textarea";

    for (const pattern of FIELD_PATTERNS) {
      if (pattern.inputTypes && !pattern.inputTypes.includes(inputType)) {
        continue;
      }
      if (pattern.patterns.some((re) => re.test(signals))) {
        return pattern;
      }
    }
    return null;
  }

  function isFillableInput(
    el: Element,
  ): el is HTMLInputElement | HTMLTextAreaElement {
    if (el instanceof HTMLTextAreaElement) {
      return !el.disabled && !el.readOnly;
    }
    if (!(el instanceof HTMLInputElement)) return false;
    const skipTypes = new Set([
      "hidden",
      "submit",
      "button",
      "reset",
      "image",
      "file",
      "checkbox",
      "radio",
      "color",
      "range",
    ]);
    if (skipTypes.has(el.type.toLowerCase())) return false;
    if (el.disabled || el.readOnly) return false;
    return true;
  }

  const ALL_CATEGORIES: Category[] = ["jobs", "rentals", "startups", "freelance"];
  const FIELD_ALIASES: Record<string, string[]> = {
    fullName: ["founderName"],
    founderName: ["fullName"],
    email: [],
    phone: [],
    portfolioUrl: ["websiteUrl"],
    websiteUrl: ["portfolioUrl"],
    yearsExperience: [],
  };

  function pickValue(field: string): string | null {
    if (!vault) return null;
    for (const cat of ALL_CATEGORIES) {
      const value = vault[cat]?.[field];
      if (typeof value === "string" && value.trim()) return value;
    }
    return null;
  }

  function getValueForMatch(match: FieldPattern): string | null {
    if (!vault) return null;
    const primary = vault[match.category]?.[match.field];
    if (typeof primary === "string" && primary.trim()) return primary;

    const fallback = pickValue(match.field);
    if (fallback) return fallback;

    const aliases = FIELD_ALIASES[match.field];
    if (aliases) {
      for (const alias of aliases) {
        const value = pickValue(alias);
        if (value) return value;
      }
    }
    return null;
  }

  function isOpenEndedTextarea(el: HTMLTextAreaElement): boolean {
    const signals = getInputSignals(el);
    if (!signals) return false;
    return OPEN_ENDED_PATTERNS.some((re) => re.test(signals));
  }

  function getFieldLabelText(
    el: HTMLInputElement | HTMLTextAreaElement,
  ): string {
    const aria = el.getAttribute("aria-label");
    if (aria?.trim()) return aria.trim();
    const root = el.getRootNode() as Document | ShadowRoot;
    const ariaLabelledBy = el.getAttribute("aria-labelledby");
    if (ariaLabelledBy) {
      const parts: string[] = [];
      ariaLabelledBy.split(/\s+/).forEach((id) => {
        const node =
          typeof (root as Document | ShadowRoot).getElementById === "function"
            ? (root as Document | ShadowRoot).getElementById(id)
            : null;
        if (node?.textContent?.trim()) parts.push(node.textContent.trim());
      });
      if (parts.length > 0) return parts.join(" ");
    }
    if (el.id) {
      try {
        const lbl = (root as ParentNode).querySelector(
          `label[for="${CSS.escape(el.id)}"]`,
        );
        if (lbl?.textContent?.trim()) return lbl.textContent.trim();
      } catch {
        // ignore
      }
    }
    const parentLabel = el.closest("label");
    if (parentLabel?.textContent?.trim()) {
      return parentLabel.textContent
        .replace(el.value || "", "")
        .replace(/\s+/g, " ")
        .trim();
    }
    if (el.placeholder?.trim()) return el.placeholder.trim();
    if (el.name) return el.name;
    return "Open-ended question";
  }

  function getMetaDescription(): string {
    const meta = document.querySelector('meta[name="description"]');
    const ogDesc = document.querySelector('meta[property="og:description"]');
    return (
      meta?.getAttribute("content") ||
      ogDesc?.getAttribute("content") ||
      ""
    ).trim();
  }

  /** Test the input's accessible label/name/placeholder/etc against the
   *  sensitive-question patterns. Returns the matching category or null. */
  function getSensitiveCategory(
    input: HTMLInputElement | HTMLTextAreaElement,
  ): SensitiveCategory | null {
    const signals = getInputSignals(input);
    if (!signals) return null;
    for (const group of SENSITIVE_PATTERNS) {
      for (const re of group.patterns) {
        if (re.test(signals)) return group.category;
      }
    }
    return null;
  }

  function processInput(el: Element): void {
    if (extensionDisabled) return;
    if (!isFillableInput(el)) return;
    if (el.hasAttribute(PROCESSED_ATTR)) return;

    // Sensitive-field gate: SSN, demographics, etc. If the user has opted
    // out of this category in Options → Privacy & Security, mark the
    // field processed-but-excluded and skip every code path below — no
    // autofill, no ghost suggestion, no AI button.
    const sensitive = getSensitiveCategory(el);
    if (sensitive && excludedSensitive.has(sensitive)) {
      el.setAttribute(PROCESSED_ATTR, "excluded-sensitive");
      el.setAttribute("data-uv-sensitive", sensitive);
      return;
    }

    // Open-ended textareas: user-authored Q&A beats AI generation when the
    // saved question matches; otherwise fall back to the AI-button flow.
    if (el instanceof HTMLTextAreaElement && isOpenEndedTextarea(el)) {
      if (tryFillFromCustomQA(el)) return;
      el.setAttribute(PROCESSED_ATTR, "ai");
      el.setAttribute("data-uv-ai", "true");
      el.addEventListener("focus", () => showAiButton(el));
      el.addEventListener("mouseenter", () => showAiButton(el));
      el.addEventListener("blur", () => scheduleAiHide());
      el.addEventListener("mouseleave", () => scheduleAiHide());
      return;
    }

    const match = matchInputToField(el);
    if (match) {
      const value = getValueForMatch(match);
      if (!value) {
        el.setAttribute(PROCESSED_ATTR, "no-value");
        return;
      }

      el.setAttribute(PROCESSED_ATTR, "matched");
      el.setAttribute("data-uv-category", match.category);
      el.setAttribute("data-uv-field", match.field);

      // Multi-page auto-fill: once the user has opted in for this origin
      // this session, silently populate empty matched fields so they don't
      // have to re-click the button on every step. Routed through the
      // shared queue so newly-discovered fields type one at a time,
      // even when several mount at once.
      if (autoFillEnabled && !el.value && !dealbreakerBlocked) {
        enqueueAutoFill(el, value);
      }

      el.addEventListener("focus", () => showButton(el, match, value));
      el.addEventListener("mouseenter", () => showButton(el, match, value));
      el.addEventListener("blur", () => scheduleHide());
      el.addEventListener("mouseleave", () => scheduleHide());

      // Ghost-text autocomplete (Copilot-style): show the suggested vault
      // value as inline gray text while the field is focused, accept on
      // Tab, dismiss on Esc, and re-render on every keystroke so the
      // ghost only shows when the typed text is still a prefix.
      el.addEventListener("focus", () => {
        // Esc-dismissal is "until next focus" per spec — clear the
        // suppression flag here, before showGhost re-evaluates it.
        ghostSuppressed.delete(el);
        showGhost(el, value);
      });
      el.addEventListener("blur", () => {
        if (ghostInput === el) hideGhost();
      });
      el.addEventListener("input", () => {
        if (ghostInput === el && !renderGhost(el, value)) hideGhost();
      });
      el.addEventListener(
        "keydown",
        (ev: Event) => {
          const e = ev as KeyboardEvent;
          if (ghostInput !== el) return;
          // Reject synthetic events. A malicious page could otherwise
          // programmatically focus a matched input and dispatch a
          // synthetic Tab keydown to silently inject the vault value
          // into the input, then read it back. isTrusted is only true
          // for events the user actually generated.
          if (!e.isTrusted) return;
          if (e.key === "Tab" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
            if (acceptGhost()) {
              // Stop the page from also processing Tab (would shift focus
              // before the page sees our injected value as part of the
              // change event).
              e.preventDefault();
              e.stopPropagation();
            }
          } else if (e.key === "Escape") {
            ghostSuppressed.add(el);
            hideGhost();
          }
        },
        // Capture phase so we run before any page-level Tab handlers.
        true,
      );
      return;
    }

    // No canonical mapping — try user-defined Q&A as a last resort. This
    // aligns with the popup copy ("for questions not in your vault") and
    // prevents a saved Q like "email" from hijacking the standard email
    // autofill path.
    tryFillFromCustomQA(el);
  }

  const inputIframeChain = new WeakMap<Element, HTMLIFrameElement[]>();
  const managedRoots = new Map<
    Document | ShadowRoot,
    {
      hostIframe?: HTMLIFrameElement;
      observer: MutationObserver;
      iframeChain: HTMLIFrameElement[];
    }
  >();
  const hookedIframes = new WeakSet<HTMLIFrameElement>();

  function deepQueryAll(root: ParentNode, selector: string): Element[] {
    const out: Element[] = [];
    const visit = (node: ParentNode) => {
      try {
        out.push(...Array.from(node.querySelectorAll(selector)));
      } catch {
        return;
      }
      let descendants: NodeListOf<Element> | null = null;
      try {
        descendants = node.querySelectorAll("*");
      } catch {
        descendants = null;
      }
      descendants?.forEach((el) => {
        const sr = (el as Element).shadowRoot;
        if (sr && sr.mode === "open") visit(sr);
      });
    };
    visit(root);
    return out;
  }

  function getInputViewportRect(input: Element): {
    top: number;
    left: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  } {
    const rect = (input as HTMLElement).getBoundingClientRect();
    const chain = inputIframeChain.get(input);
    if (!chain || chain.length === 0) return rect;
    let dx = 0;
    let dy = 0;
    for (const iframe of chain) {
      if (!iframe.isConnected) return rect;
      const off = iframe.getBoundingClientRect();
      dx += off.left;
      dy += off.top;
    }
    return {
      top: rect.top + dy,
      left: rect.left + dx,
      right: rect.right + dx,
      bottom: rect.bottom + dy,
      width: rect.width,
      height: rect.height,
    };
  }

  function rootIframeChain(root: Document | ShadowRoot): HTMLIFrameElement[] {
    const entry = managedRoots.get(root);
    return entry ? entry.iframeChain : [];
  }

  function scanRoot(
    root: Document | ShadowRoot,
    iframeChain: HTMLIFrameElement[] = rootIframeChain(root),
  ): void {
    deepQueryAll(root, "input, textarea").forEach((el) => {
      if (iframeChain.length > 0) inputIframeChain.set(el, iframeChain);
      processInput(el);
    });
    hookSameOriginIframes(root, iframeChain);
    scheduleFormEvaluation();
  }

  // --- Failed-mapping telemetry --------------------------------------------
  // After the DOM settles we evaluate each form: if < 50% of its fillable
  // inputs were matched by the mapping dictionary, send a sanitised HTML
  // snapshot to Supabase so we can grow the dictionary for that portal.

  const FAILED_MAPPING_THRESHOLD = 0.5;
  const FAILED_MAPPING_MIN_INPUTS = 3;
  const FAILED_MAPPING_DEDUP_MS = 7 * 24 * 60 * 60 * 1000;
  const FAILED_MAPPING_DEDUP_KEY = "uv_failed_mapping_reports";
  const FAILED_MAPPING_HTML_CAP = 32_000;
  const FAILED_MAPPING_SETTLE_MS = 2500;

  let formEvalTimer: number | null = null;

  function scheduleFormEvaluation(): void {
    if (formEvalTimer != null) {
      clearTimeout(formEvalTimer);
    }
    formEvalTimer = window.setTimeout(() => {
      formEvalTimer = null;
      evaluateFormMappings().catch(() => {
        // ignore — telemetry is best-effort
      });
    }, FAILED_MAPPING_SETTLE_MS);
  }

  // Whitelist of attributes worth keeping for mapping-dictionary work.
  // Everything else (placeholder, aria-*, title, alt, label text, data-*,
  // class, style, src, on*) is dropped to avoid leaking user-specific text.
  const TELEMETRY_ALLOWED_ATTRS = new Set([
    "id",
    "name",
    "type",
    "autocomplete",
    "role",
    "inputmode",
    "for",
    "required",
    "maxlength",
    "minlength",
    "pattern",
    "multiple",
    "accept",
    "tabindex",
    "step",
    "min",
    "max",
  ]);

  function sanitizeFormHtml(form: Element): string {
    let clone: Element;
    try {
      clone = form.cloneNode(true) as Element;
    } catch {
      return "";
    }
    clone
      .querySelectorAll(
        "script, style, svg, noscript, iframe, img, video, audio, picture, canvas, link, meta",
      )
      .forEach((n) => n.remove());
    const walk = (node: Element) => {
      Array.from(node.attributes).forEach((attr) => {
        if (!TELEMETRY_ALLOWED_ATTRS.has(attr.name)) {
          node.removeAttribute(attr.name);
          return;
        }
        if (attr.value && attr.value.length > 256) {
          node.setAttribute(attr.name, attr.value.slice(0, 256));
        }
      });
      Array.from(node.children).forEach(walk);
      // Strip text + comment nodes — labels/legends often interpolate user
      // data ("Hi John, confirm your email") which we must not exfiltrate.
      Array.from(node.childNodes).forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
          (child as Text).data = "";
        } else if (child.nodeType === Node.COMMENT_NODE) {
          child.parentNode?.removeChild(child);
        }
      });
      if (
        node instanceof HTMLInputElement ||
        node instanceof HTMLTextAreaElement
      ) {
        try {
          (node as HTMLInputElement | HTMLTextAreaElement).value = "";
        } catch {
          // ignore
        }
      }
    };
    walk(clone);
    let html = clone.outerHTML;
    if (html.length > FAILED_MAPPING_HTML_CAP) {
      html = html.slice(0, FAILED_MAPPING_HTML_CAP);
    }
    return html;
  }

  interface DedupEntry {
    lastAt: number;
  }

  function getDedupMap(): Promise<Record<string, DedupEntry>> {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([FAILED_MAPPING_DEDUP_KEY], (stored) => {
          void chrome.runtime.lastError;
          resolve(
            (stored?.[FAILED_MAPPING_DEDUP_KEY] ?? {}) as Record<
              string,
              DedupEntry
            >,
          );
        });
      } catch {
        resolve({});
      }
    });
  }

  function persistDedupMap(map: Record<string, DedupEntry>): void {
    try {
      chrome.storage.local.set({ [FAILED_MAPPING_DEDUP_KEY]: map }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // ignore
    }
  }

  async function alreadyReported(reportKey: string): Promise<boolean> {
    const map = await getDedupMap();
    const entry = map[reportKey];
    if (!entry) return false;
    return Date.now() - entry.lastAt < FAILED_MAPPING_DEDUP_MS;
  }

  async function markReported(reportKey: string): Promise<void> {
    const map = await getDedupMap();
    const now = Date.now();
    Object.keys(map).forEach((k) => {
      if (now - map[k].lastAt > FAILED_MAPPING_DEDUP_MS) delete map[k];
    });
    map[reportKey] = { lastAt: now };
    persistDedupMap(map);
  }

  async function unmarkReported(reportKey: string): Promise<void> {
    const map = await getDedupMap();
    if (map[reportKey] === undefined) return;
    delete map[reportKey];
    persistDedupMap(map);
  }

  // In-memory lock to avoid re-entrant reports inside this frame between
  // `alreadyReported` (read) and `markReported` (write). Storage lookups are
  // async so two concurrent evaluations could both see "not reported" and
  // both fire — the in-flight Set short-circuits that.
  const inFlightReports = new Set<string>();

  function countFormMatches(form: Element): {
    total: number;
    matched: number;
  } {
    const inputs = deepQueryAll(form, "input, textarea").filter(
      isFillableInput,
    );
    const total = inputs.length;
    // Custom-QA hits are user-authored coverage and must not inflate the
    // dictionary's match rate — failed-mapping telemetry tracks how well
    // FIELD_PATTERNS covers the form, not how many personal answers a user
    // has saved.
    const matched = inputs.filter(
      (el) =>
        el.getAttribute(PROCESSED_ATTR) === "matched" &&
        el.getAttribute("data-uv-source") !== "custom-qa",
    ).length;
    return { total, matched };
  }

  async function reportFailedMapping(args: {
    formIndex: number | null;
    total: number;
    matched: number;
    html: string;
  }): Promise<void> {
    if (!args.html) return;
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
    const reportKey = `${location.hostname}|${location.pathname}|f${args.formIndex ?? "doc"}`;
    if (inFlightReports.has(reportKey)) return;
    if (await alreadyReported(reportKey)) return;

    inFlightReports.add(reportKey);
    let markedPersisted = false;
    try {
      await markReported(reportKey);
      markedPersisted = true;

      const response = await new Promise<
        { ok?: boolean; error?: string; skipped?: string } | undefined
      >((resolve) => {
        try {
          chrome.runtime.sendMessage(
            {
              type: "RECORD_FAILED_MAPPING",
              url: location.href,
              hostname: location.hostname,
              pathname: location.pathname,
              formIndex: args.formIndex,
              totalInputs: args.total,
              matchedInputs: args.matched,
              htmlStructure: args.html,
              userAgent: navigator.userAgent,
            },
            (resp: unknown) => {
              void chrome.runtime.lastError;
              resolve(
                resp as
                  | { ok?: boolean; error?: string; skipped?: string }
                  | undefined,
              );
            },
          );
        } catch {
          resolve(undefined);
        }
      });

      // Roll back the dedup mark if the insert was rejected for a transient
      // reason. `skipped` outcomes (no Supabase config, validation failure)
      // are treated as terminal — retrying won't help until config changes,
      // and we don't want to spam.
      if (!response?.ok && !response?.skipped && markedPersisted) {
        await unmarkReported(reportKey);
      }
    } catch {
      if (markedPersisted) {
        await unmarkReported(reportKey).catch(() => {
          // ignore
        });
      }
    } finally {
      inFlightReports.delete(reportKey);
    }
  }

  async function evaluateFormMappings(): Promise<void> {
    // Only evaluate roots owned by this frame's document — child frames have
    // their own content script and report independently with their own URL.
    const candidateRoots: Array<Document | ShadowRoot> = [];
    managedRoots.forEach((entry, root) => {
      if (!entry.hostIframe) candidateRoots.push(root);
    });
    if (!candidateRoots.includes(document)) candidateRoots.push(document);

    const seen = new Set<Element>();
    const forms: Element[] = [];
    for (const root of candidateRoots) {
      deepQueryAll(root, "form").forEach((form) => {
        if (seen.has(form)) return;
        seen.add(form);
        forms.push(form);
      });
    }

    if (forms.length === 0) {
      const inputs = deepQueryAll(document, "input, textarea").filter(
        isFillableInput,
      );
      if (inputs.length < FAILED_MAPPING_MIN_INPUTS) return;
      // Mirror countFormMatches: custom-qa hits are user-authored coverage
      // and must not inflate dictionary match-rate telemetry.
      const matched = inputs.filter(
        (el) =>
          el.getAttribute(PROCESSED_ATTR) === "matched" &&
          el.getAttribute("data-uv-source") !== "custom-qa",
      ).length;
      if (matched / inputs.length >= FAILED_MAPPING_THRESHOLD) return;
      if (!document.body) return;
      await reportFailedMapping({
        formIndex: null,
        total: inputs.length,
        matched,
        html: sanitizeFormHtml(document.body),
      });
      return;
    }

    for (let i = 0; i < forms.length; i++) {
      const form = forms[i];
      const { total, matched } = countFormMatches(form);
      if (total < FAILED_MAPPING_MIN_INPUTS) continue;
      if (matched / total >= FAILED_MAPPING_THRESHOLD) continue;
      await reportFailedMapping({
        formIndex: i,
        total,
        matched,
        html: sanitizeFormHtml(form),
      });
    }
  }

  function hookSameOriginIframes(
    root: Document | ShadowRoot,
    parentChain: HTMLIFrameElement[],
  ): void {
    deepQueryAll(root, "iframe").forEach((node) => {
      const iframe = node as HTMLIFrameElement;
      if (hookedIframes.has(iframe)) return;
      let win: Window | null = null;
      try {
        win = iframe.contentWindow;
      } catch {
        return;
      }
      if (!win) return;
      hookedIframes.add(iframe);
      const childChain = [...parentChain, iframe];
      const hookOnce = () => {
        let innerDoc: Document | null = null;
        let innerWin: Window | null = null;
        try {
          innerDoc = iframe.contentDocument;
          innerWin = iframe.contentWindow;
        } catch {
          return;
        }
        if (!innerDoc || !innerWin) return;
        if (
          (innerWin as unknown as { __uvContentLoaded?: boolean })
            .__uvContentLoaded === true
        ) {
          return;
        }
        if (managedRoots.has(innerDoc)) return;
        observeRoot(innerDoc, iframe, childChain);
        scanRoot(innerDoc, childChain);
      };
      hookOnce();
      iframe.addEventListener("load", hookOnce);
    });
  }

  function disconnectRoot(root: Document | ShadowRoot): void {
    const entry = managedRoots.get(root);
    if (!entry) return;
    try {
      entry.observer.disconnect();
    } catch {
      // ignore
    }
    managedRoots.delete(root);
  }

  function observeRoot(
    root: Document | ShadowRoot,
    hostIframe?: HTMLIFrameElement,
    iframeChain: HTMLIFrameElement[] = hostIframe ? [hostIframe] : [],
  ): void {
    if (managedRoots.has(root)) return;

    deepQueryAll(root, "*").forEach((el) => {
      const sr = (el as Element).shadowRoot;
      if (sr && sr.mode === "open") observeRoot(sr, hostIframe, iframeChain);
    });

    let scanScheduled = false;
    const scheduleScan = () => {
      if (scanScheduled) return;
      scanScheduled = true;
      const run = () => {
        scanScheduled = false;
        if (!managedRoots.has(root)) return;
        scanRoot(root, iframeChain);
      };
      if (typeof requestIdleCallback === "function") {
        requestIdleCallback(run, { timeout: 300 });
      } else {
        setTimeout(run, 150);
      }
    };

    const handleAddedNode = (node: Node) => {
      if (!(node instanceof Element)) return;
      if (
        node instanceof HTMLInputElement ||
        node instanceof HTMLTextAreaElement ||
        node instanceof HTMLIFrameElement
      ) {
        scheduleScan();
      }
      const sr = node.shadowRoot;
      if (sr && sr.mode === "open") observeRoot(sr, hostIframe, iframeChain);
      try {
        if (node.querySelector?.("input, textarea, iframe")) scheduleScan();
        node.querySelectorAll?.("*").forEach((el) => {
          const inner = (el as Element).shadowRoot;
          if (inner && inner.mode === "open") {
            observeRoot(inner, hostIframe, iframeChain);
          }
        });
      } catch {
        // ignore
      }
    };

    const handleRemovedNode = (node: Node) => {
      if (!(node instanceof Element)) return;
      const removedDocs: Array<Document | ShadowRoot> = [];
      managedRoots.forEach((entry, managed) => {
        if (managed === root) return;
        if (entry.hostIframe && node.contains(entry.hostIframe)) {
          removedDocs.push(managed);
          return;
        }
        if (managed instanceof ShadowRoot && node.contains(managed.host)) {
          removedDocs.push(managed);
        }
      });
      removedDocs.forEach(disconnectRoot);
    };

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "childList") {
          if (m.addedNodes.length > 0) m.addedNodes.forEach(handleAddedNode);
          if (m.removedNodes.length > 0) m.removedNodes.forEach(handleRemovedNode);
          continue;
        }
        if (
          m.type === "attributes" &&
          (m.target instanceof HTMLInputElement ||
            m.target instanceof HTMLTextAreaElement)
        ) {
          scheduleScan();
        }
      }
    });
    const target: Node =
      root instanceof Document ? root.documentElement : (root as Node);
    try {
      observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["id", "name", "aria-label", "placeholder"],
      });
    } catch {
      // ignore (root may have been detached)
    }

    managedRoots.set(root, { hostIframe, observer, iframeChain });

    if (hostIframe && root instanceof Document) {
      const onUnload = () => disconnectRoot(root);
      try {
        (root.defaultView ?? hostIframe.contentWindow)?.addEventListener(
          "pagehide",
          onUnload,
          { once: true },
        );
      } catch {
        // ignore
      }
    }
  }

  function scanPage(): void {
    if (extensionDisabled) return;
    scanRoot(document);
    managedRoots.forEach((entry, root) => {
      if (root === document) return;
      scanRoot(root, entry.iframeChain);
    });
  }

  function showButton(
    input: HTMLInputElement | HTMLTextAreaElement,
    match: FieldPattern,
    value: string,
  ): void {
    if (!containerEl || !labelEl) return;
    // Re-check at show-time — listeners attached before the user toggled
    // the privacy setting must not leak UI for blacklisted hosts or
    // newly-excluded sensitive fields.
    if (isPrivacyBlockedForInput(input)) return;
    // Dealbreaker hard-block: when the current job page violates the
    // user's dealbreakers, we never offer to autofill it. The banner
    // makes the reason visible; the suppressed button is the action.
    if (dealbreakerBlocked) return;
    cancelHide();
    activeInput = input;
    activeMatch = match;
    activeValue = value;
    labelEl.textContent = match.label;
    positionContainer(input);
    containerEl.dataset.visible = "true";
  }

  function scheduleHide(): void {
    cancelHide();
    hideTimer = setTimeout(() => {
      if (!containerEl) return;
      containerEl.dataset.visible = "false";
      activeInput = null;
      activeMatch = null;
      activeValue = null;
    }, 250);
  }

  function cancelHide(): void {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function positionContainer(
    input: HTMLInputElement | HTMLTextAreaElement,
  ): void {
    if (!containerEl) return;
    const rect = getInputViewportRect(input);
    const containerHeight = 22;
    const top = rect.top + rect.height / 2 - containerHeight / 2;
    const right = window.innerWidth - rect.right + 6;
    containerEl.style.top = `${Math.max(4, top)}px`;
    containerEl.style.right = `${Math.max(4, right)}px`;
    containerEl.style.left = "auto";
  }

  function repositionIfActive(): void {
    if (activeInput && containerEl?.dataset.visible === "true") {
      positionContainer(activeInput);
    }
    if (aiActiveInput && aiContainerEl?.dataset.visible === "true") {
      positionAiContainer(aiActiveInput);
    }
  }

  function showAiButton(input: HTMLTextAreaElement): void {
    if (!aiContainerEl) return;
    if (isPrivacyBlockedForInput(input)) return;
    cancelAiHide();
    aiActiveInput = input;
    positionAiContainer(input);
    aiContainerEl.dataset.visible = "true";
  }

  function scheduleAiHide(): void {
    cancelAiHide();
    aiHideTimer = setTimeout(() => {
      if (!aiContainerEl || aiStreaming) return;
      aiContainerEl.dataset.visible = "false";
      aiActiveInput = null;
    }, 250);
  }

  function cancelAiHide(): void {
    if (aiHideTimer) {
      clearTimeout(aiHideTimer);
      aiHideTimer = null;
    }
  }

  function positionAiContainer(input: HTMLTextAreaElement): void {
    if (!aiContainerEl) return;
    const rect = getInputViewportRect(input);
    const top = Math.max(4, rect.top + 6);
    const right = Math.max(4, window.innerWidth - rect.right + 6);
    aiContainerEl.style.top = `${top}px`;
    aiContainerEl.style.right = `${right}px`;
    aiContainerEl.style.left = "auto";
  }

  function setAiButtonState(
    text: string,
    opts: { busy?: boolean; success?: boolean; error?: boolean } = {},
  ): void {
    if (!aiButtonEl) return;
    const icon = opts.busy
      ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`
      : opts.success
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`
        : opts.error
          ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
          : "";
    aiButtonEl.innerHTML = `${icon}<span>${text}</span>`;
    aiButtonEl.dataset.busy = opts.busy ? "true" : "false";
    if (opts.success) {
      aiButtonEl.style.background =
        "linear-gradient(135deg, #10b981 0%, #059669 100%)";
    } else if (opts.error) {
      aiButtonEl.style.background =
        "linear-gradient(135deg, #ef4444 0%, #b91c1c 100%)";
    } else {
      aiButtonEl.style.background = "";
    }
  }

  function resetAiButton(): void {
    if (!aiButtonEl) return;
    aiButtonEl.innerHTML = AI_BUTTON_DEFAULT_HTML;
    aiButtonEl.dataset.busy = "false";
    aiButtonEl.style.background = "";
  }

  function startAiGeneration(input: HTMLTextAreaElement): void {
    if (typeof chrome === "undefined" || !chrome.runtime?.connect) {
      setAiButtonState("Unavailable", { error: true });
      setTimeout(resetAiButton, 2000);
      return;
    }
    // Refuse AI generation on blacklisted hosts or excluded sensitive
    // fields. The button shouldn't be visible in those cases, but a
    // synthesized click or stale listener could still reach here.
    if (isPrivacyBlockedForInput(input)) {
      setAiButtonState("Disabled", { error: true });
      setTimeout(resetAiButton, 1500);
      return;
    }

    aiStreaming = true;
    setAiButtonState("Generating", { busy: true });
    setNativeValue(input, "");

    const label = getFieldLabelText(input);
    const metaDescription = getMetaDescription();
    const pageTitle = document.title;
    const pageUrl = location.href;

    let port: chrome.runtime.Port;
    try {
      port = chrome.runtime.connect({ name: "uv-ai-generate" });
    } catch (err) {
      console.error("[universal-vault] failed to connect to background:", err);
      aiStreaming = false;
      setAiButtonState("Error", { error: true });
      setTimeout(resetAiButton, 2500);
      return;
    }
    aiPort = port;

    port.onMessage.addListener(
      (msg: { type: string; text?: string; message?: string }) => {
        if (msg?.type === "chunk" && typeof msg.text === "string") {
          const next = (input.value || "") + msg.text;
          setNativeValue(input, next);
          try {
            input.selectionStart = input.selectionEnd = input.value.length;
          } catch {
            // ignore
          }
        } else if (msg?.type === "done") {
          finishAi(true);
        } else if (msg?.type === "error") {
          console.error("[universal-vault] AI error:", msg.message);
          aiStreaming = false;
          setAiButtonState("Error", { error: true });
          setTimeout(resetAiButton, 3000);
          try {
            port.disconnect();
          } catch {
            // ignore
          }
          aiPort = null;
        }
      },
    );

    port.onDisconnect.addListener(() => {
      if (aiStreaming) finishAi(false);
      aiPort = null;
    });

    port.postMessage({
      type: "generate",
      label,
      metaDescription,
      pageTitle,
      pageUrl,
    });
  }

  function finishAi(success: boolean): void {
    aiStreaming = false;
    setAiButtonState(success ? "Done" : "Stopped", { success });
    if (success && aiActiveInput) {
      markFilled(aiActiveInput);
    }
    setTimeout(resetAiButton, 1500);
    try {
      aiPort?.disconnect();
    } catch {
      // ignore
    }
    aiPort = null;
  }

  // -------------------------------------------------------------------------
  // Session-scoped auto-fill flag.
  //
  // Once the user clicks the per-field "Autofill" button on a site, we treat
  // that as a green light to fill the rest of this site's fields for the rest
  // of the browser session — including the next pages of multi-step forms
  // (Workday, Greenhouse multi-step, etc). The flag lives in
  // chrome.storage.session so it survives full page reloads and SPA
  // navigation but is cleared when the user closes Chrome.
  //
  // Scope is keyed by origin so giving consent on jobs.acme.com doesn't leak
  // to housing.example.com in the same browser session.
  // -------------------------------------------------------------------------

  const SESSION_AUTOFILL_KEY = `uv:autofill:enabled:${location.origin}`;
  const FILLED_HIGHLIGHT_COLOR = "#dbeafe"; // Tailwind blue-100, very light blue
  let autoFillEnabled = false;

  /** Apply a subtle inline background colour so the user can see at a glance
   *  which inputs were populated by us. We use setProperty(..., "important")
   *  because some sites (Workday, Greenhouse) apply !important rules to their
   *  own inputs. The original colour is preserved on data-uv-prev-bg in case
   *  we ever want to restore it. */
  // ---------------------------------------------------------------------
  // Ghost-text autocomplete
  // ---------------------------------------------------------------------

  function buildGhost(): void {
    if (ghostEl) return;
    // Stub host in light DOM. We deliberately keep it empty and styled to
    // 0x0 so it doesn't influence layout, focus order, or accessibility.
    // The real overlay lives inside the closed shadow root below — closed
    // mode means `host.shadowRoot` is null from outside, so page JS cannot
    // read the suggestion text via DOM traversal.
    ghostHostEl = document.createElement("div");
    ghostHostEl.setAttribute("aria-hidden", "true");
    ghostHostEl.style.cssText =
      "all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; pointer-events: none; z-index: 2147483645;";
    const root = ghostHostEl.attachShadow({ mode: "closed" });
    // Styles live INSIDE the shadow tree because page-level CSS can't
    // cross the shadow boundary. The typed span uses color: transparent so
    // the input's own glyphs show through underneath with their real
    // metrics; the suggestion span is the visible gray "ghost" text.
    root.innerHTML = `
      <style>
        :host { display: block; }
        .uv-ghost-overlay {
          position: fixed;
          margin: 0;
          padding: 0;
          border: 0;
          background: transparent;
          pointer-events: none;
          overflow: hidden;
          box-sizing: border-box;
          display: none;
        }
        .uv-ghost-overlay[data-visible="true"] { display: block; }
        .uv-ghost-typed { color: transparent !important; }
        .uv-ghost-suggest { color: #9ca3af !important; opacity: 0.85; }
      </style>
      <div class="uv-ghost-overlay" aria-hidden="true">
        <span class="uv-ghost-typed"></span><span class="uv-ghost-suggest"></span>
      </div>
    `;
    ghostEl = root.querySelector(".uv-ghost-overlay") as HTMLDivElement;
    ghostTypedEl = root.querySelector(".uv-ghost-typed") as HTMLSpanElement;
    ghostSuggestEl = root.querySelector(".uv-ghost-suggest") as HTMLSpanElement;
    document.documentElement.appendChild(ghostHostEl);
  }

  /** Copy the input's text-rendering computed styles to the ghost overlay
   *  so the suggestion lines up character-for-character with what the user
   *  is typing into the real input underneath. */
  function copyInputStyleToGhost(
    input: HTMLInputElement | HTMLTextAreaElement,
  ): void {
    if (!ghostEl) return;
    const cs = window.getComputedStyle(input);
    ghostEl.style.fontFamily = cs.fontFamily;
    ghostEl.style.fontSize = cs.fontSize;
    ghostEl.style.fontWeight = cs.fontWeight;
    ghostEl.style.fontStyle = cs.fontStyle;
    ghostEl.style.letterSpacing = cs.letterSpacing;
    ghostEl.style.lineHeight = cs.lineHeight;
    ghostEl.style.textTransform = cs.textTransform;
    ghostEl.style.textIndent = cs.textIndent;
    ghostEl.style.direction = cs.direction;
    ghostEl.style.textAlign = cs.textAlign;
    if (input instanceof HTMLTextAreaElement) {
      ghostEl.style.whiteSpace = "pre-wrap";
      ghostEl.style.wordBreak = "break-word";
    } else {
      ghostEl.style.whiteSpace = "pre";
      ghostEl.style.wordBreak = "normal";
    }
  }

  function positionGhost(input: HTMLInputElement | HTMLTextAreaElement): void {
    if (!ghostEl) return;
    const rect = getInputViewportRect(input);
    const cs = window.getComputedStyle(input);
    const padTop = parseFloat(cs.paddingTop) || 0;
    const padLeft = parseFloat(cs.paddingLeft) || 0;
    const padRight = parseFloat(cs.paddingRight) || 0;
    const padBottom = parseFloat(cs.paddingBottom) || 0;
    const borderLeft = parseFloat(cs.borderLeftWidth) || 0;
    const borderRight = parseFloat(cs.borderRightWidth) || 0;
    const borderTop = parseFloat(cs.borderTopWidth) || 0;
    const borderBottom = parseFloat(cs.borderBottomWidth) || 0;
    ghostEl.style.top = `${rect.top + borderTop + padTop}px`;
    ghostEl.style.left = `${rect.left + borderLeft + padLeft}px`;
    ghostEl.style.width = `${Math.max(
      0,
      rect.width - borderLeft - borderRight - padLeft - padRight,
    )}px`;
    ghostEl.style.height = `${Math.max(
      0,
      rect.height - borderTop - borderBottom - padTop - padBottom,
    )}px`;
  }

  function isPrefixMatch(typed: string, value: string): boolean {
    if (!typed) return true;
    return value.toLowerCase().startsWith(typed.toLowerCase());
  }

  /** Update the overlay text based on what the user has typed so far. The
   *  typed prefix is rendered with the user's exact characters (case
   *  preserved) so the transparent span matches the real glyph widths,
   *  and the remainder is the suffix of the suggestion. Returns false when
   *  the ghost should be hidden — e.g. nothing left to suggest, or the
   *  user has typed something that diverges from the suggestion. */
  function renderGhost(
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string,
  ): boolean {
    if (!ghostEl) return false;
    const typed = input.value;
    if (!isPrefixMatch(typed, value)) return false;
    const remainder = value.slice(typed.length);
    if (!remainder) return false;
    if (!ghostTypedEl || !ghostSuggestEl) return false;
    ghostTypedEl.textContent = typed;
    ghostSuggestEl.textContent = remainder;
    ghostEl.setAttribute("data-visible", "true");
    return true;
  }

  function ghostOnScrollOrResize(): void {
    if (!ghostInput) return;
    if (!ghostInput.isConnected) {
      hideGhost();
      return;
    }
    positionGhost(ghostInput);
  }

  function attachGhostReposListeners(): void {
    // Capture-phase scroll so we catch scrolls on inner containers too,
    // not just window. The browser ignores duplicate identical
    // (target, type, capture, listener) registrations, so calling this
    // repeatedly across focus changes is safe.
    window.addEventListener("scroll", ghostOnScrollOrResize, true);
    window.addEventListener("resize", ghostOnScrollOrResize);
  }

  function detachGhostReposListeners(): void {
    window.removeEventListener("scroll", ghostOnScrollOrResize, true);
    window.removeEventListener("resize", ghostOnScrollOrResize);
  }

  function showGhost(
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string,
  ): void {
    if (!value) return;
    if (ghostSuppressed.has(input)) return;
    // Don't reveal a suggestion through a masked field — that would defeat
    // the masking. Also skip non-text-rendering inputs.
    if (input instanceof HTMLInputElement) {
      const t = (input.type || "").toLowerCase();
      if (t === "password" || t === "hidden" || t === "file") return;
    }
    buildGhost();
    ghostInput = input;
    ghostValue = value;
    copyInputStyleToGhost(input);
    positionGhost(input);
    if (!renderGhost(input, value)) {
      hideGhost();
      return;
    }
    attachGhostReposListeners();
  }

  function hideGhost(): void {
    if (ghostEl) {
      ghostEl.removeAttribute("data-visible");
    }
    ghostInput = null;
    ghostValue = "";
    detachGhostReposListeners();
  }

  /** Tab-key handler: commit the current ghost suggestion into the real
   *  input via the same setNativeValue path used by the Autofill button,
   *  so React/Vue/Workday's controlled-input listeners see a proper
   *  input+change event. Returns true when something was actually
   *  injected so the keydown handler knows whether to swallow Tab. */
  function acceptGhost(): boolean {
    if (!ghostInput || !ghostValue) return false;
    if (!isPrefixMatch(ghostInput.value, ghostValue)) return false;
    if (ghostInput.value === ghostValue) return false;
    // Type only the missing suffix so whatever the user already typed
    // stays exactly as they typed it. Hide the overlay first so it
    // doesn't re-render while characters are streaming in.
    const target = ghostInput;
    const value = ghostValue;
    hideGhost();
    enqueueAutoFill(target, value, { startFromCurrent: true });
    return true;
  }

  function markFilled(el: HTMLInputElement | HTMLTextAreaElement): void {
    if (el.getAttribute("data-uv-filled") === "true") return;
    try {
      const prev = el.style.backgroundColor;
      if (prev) el.setAttribute("data-uv-prev-bg", prev);
      el.style.setProperty(
        "background-color",
        FILLED_HIGHLIGHT_COLOR,
        "important",
      );
      el.setAttribute("data-uv-filled", "true");
    } catch {
      // ignore — styling is best-effort
    }
  }

  /** Strictly decode the persisted flag: only the exact shape we wrote
   *  ({ enabled: true, ts: number }) counts as opted-in. Defensive against
   *  any other truthy payload landing in this slot. */
  function decodeAutoFillFlag(raw: unknown): boolean {
    return (
      typeof raw === "object" &&
      raw !== null &&
      (raw as { enabled?: unknown }).enabled === true
    );
  }

  function loadAutoFillFlag(): Promise<void> {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage?.session) {
        resolve();
        return;
      }
      try {
        chrome.storage.session.get([SESSION_AUTOFILL_KEY], (result) => {
          autoFillEnabled = decodeAutoFillFlag(result?.[SESSION_AUTOFILL_KEY]);
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  function setAutoFillFlag(enabled: boolean): void {
    autoFillEnabled = enabled;
    if (typeof chrome === "undefined" || !chrome.storage?.session) return;
    try {
      if (enabled) {
        chrome.storage.session.set({
          [SESSION_AUTOFILL_KEY]: { enabled: true, ts: Date.now() },
        });
      } else {
        chrome.storage.session.remove(SESSION_AUTOFILL_KEY);
      }
    } catch {
      // ignore
    }
  }

  /** Sweep every fillable input we can see and silently fill the ones that
   *  match a known field pattern AND are still empty. This is what runs
   *  after the user opts in (button click) and on every subsequent page
   *  load / SPA route change. */
  function autoFillAllMatched(): number {
    if (extensionDisabled) return 0;
    if (!autoFillEnabled) return 0;
    // Mirror the per-field gate at the bulk entry point so we don't
    // even walk the DOM when the page is blocked.
    if (dealbreakerBlocked) return 0;
    const roots: Array<Document | ShadowRoot> = [document];
    managedRoots.forEach((_entry, root) => {
      if (!roots.includes(root)) roots.push(root);
    });
    let filled = 0;
    for (const root of roots) {
      deepQueryAll(root, "input, textarea").forEach((el) => {
        if (!isFillableInput(el)) return;
        if (el.value) return;
        // Defense-in-depth: even if processInput hasn't tagged this
        // element yet (race during SPA mounts), we still refuse to
        // autofill an opted-out sensitive field.
        const sens = getSensitiveCategory(el);
        if (sens && excludedSensitive.has(sens)) return;
        const match = matchInputToField(el);
        if (!match) return;
        const value = getValueForMatch(match);
        if (!value) return;
        enqueueAutoFill(el, value);
        filled += 1;
      });
    }
    return filled;
  }

  // -------------------------------------------------------------------------
  // Required-field validation — after autofill executes, scan for empty
  // "required" fields the user still needs to touch and highlight them
  // with a pulsing orange outline + a toast saying "N fields require
  // your manual input". Prevents the user from blindly clicking Submit
  // on a half-filled form.
  // -------------------------------------------------------------------------

  const REQUIRED_HIGHLIGHT_STYLE_ID = "uv-required-highlight-style";
  const REQUIRED_HIGHLIGHT_ATTR = "data-uv-required-empty";
  let requiredHighlightTimer: ReturnType<typeof setTimeout> | null = null;

  const REQUIRED_HIGHLIGHT_CSS = `
    @keyframes uv-required-pulse {
      0%, 100% {
        box-shadow:
          0 0 0 2px rgba(249, 115, 22, 0.95),
          0 0 0 6px rgba(249, 115, 22, 0);
      }
      50% {
        box-shadow:
          0 0 0 2px rgba(249, 115, 22, 1),
          0 0 0 8px rgba(249, 115, 22, 0.35);
      }
    }
    [${REQUIRED_HIGHLIGHT_ATTR}] {
      outline: 2px solid #f97316 !important;
      outline-offset: 1px !important;
      border-color: #f97316 !important;
      animation: uv-required-pulse 1.4s ease-in-out infinite !important;
    }
  `;

  /** Inject keyframes + outline rule into a stylesheet scope. Document-level
   *  CSS does NOT cross shadow boundaries — so for fields living inside
   *  open shadow roots (custom React widgets, web components) the rule
   *  must be re-injected into each ShadowRoot we tag. Idempotent via the
   *  fixed style-element id. */
  function ensureRequiredHighlightStyle(scope: Document | ShadowRoot): void {
    const host: ParentNode =
      scope instanceof Document
        ? scope.head || scope.documentElement
        : scope;
    if (!host) return;
    const existing =
      scope instanceof Document
        ? scope.getElementById(REQUIRED_HIGHLIGHT_STYLE_ID)
        : (scope as ShadowRoot).getElementById?.(REQUIRED_HIGHLIGHT_STYLE_ID) ??
          (scope as ParentNode).querySelector(
            `#${REQUIRED_HIGHLIGHT_STYLE_ID}`,
          );
    if (existing) return;
    const style = document.createElement("style");
    style.id = REQUIRED_HIGHLIGHT_STYLE_ID;
    style.textContent = REQUIRED_HIGHLIGHT_CSS;
    host.appendChild(style);
  }

  /** Tear down all currently-pulsing highlights. Called before each new
   *  validation pass so re-running autofill clears stale orange borders
   *  on fields the user has since filled. */
  function clearRequiredHighlights(): void {
    const roots: Array<Document | ShadowRoot> = [document];
    managedRoots.forEach((_entry, root) => {
      if (!roots.includes(root)) roots.push(root);
    });
    for (const root of roots) {
      deepQueryAll(root, `[${REQUIRED_HIGHLIGHT_ATTR}]`).forEach((el) => {
        (el as HTMLElement).removeAttribute(REQUIRED_HIGHLIGHT_ATTR);
      });
    }
  }

  /** "Required" can be expressed several ways across ATS vendors:
   *  - native `required` attribute (Greenhouse, native HTML forms)
   *  - `aria-required="true"` (Workday, Lever, custom React widgets)
   *  - a red asterisk in the visible label text — Workday/Greenhouse
   *    both render this, sometimes WITHOUT the aria attribute. We also
   *    check `aria-labelledby` for the same asterisk pattern. */
  function isFieldMarkedRequired(el: Element): boolean {
    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      if (el.required) return true;
    }
    if (el.getAttribute("aria-required") === "true") return true;

    // Resolve the field's accessible label and look for an asterisk.
    // Scope all label lookups to the field's own root (Document OR
    // ShadowRoot) — querying the main document for an id that lives
    // inside a shadow tree returns nothing, so shadow-DOM forms used
    // to silently lose their required-marking.
    const root = el.getRootNode() as Document | ShadowRoot;
    const labels: Element[] = [];
    const id = (el as HTMLElement).id;
    if (id) {
      try {
        const byFor = (root as ParentNode).querySelector(
          `label[for="${CSS.escape(id)}"]`,
        );
        if (byFor) labels.push(byFor);
      } catch {
        // CSS.escape can throw on bizarre ids in very old engines — skip.
      }
    }
    const wrapping = el.closest("label");
    if (wrapping) labels.push(wrapping);
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      for (const ref of labelledBy.split(/\s+/).filter(Boolean)) {
        try {
          // ShadowRoot also implements getElementById — both branches
          // share the call shape so we don't have to fork.
          const node =
            (root as Document | ShadowRoot).getElementById?.(ref) ?? null;
          if (node) labels.push(node);
        } catch {
          // ignore
        }
      }
    }
    for (const lbl of labels) {
      // Trailing/leading "*" or a "required" sentinel are the two
      // common patterns. We don't want to match an asterisk buried
      // mid-sentence (e.g. footnote references), so anchor to either
      // end or to a span/abbr child whose textContent is just "*".
      const text = (lbl.textContent || "").trim();
      if (/(?:^\s*\*|\*\s*$)/.test(text)) return true;
      const star = lbl.querySelector(
        '[class*="required" i], [aria-label="required" i], abbr[title*="required" i]',
      );
      if (star) return true;
    }
    return false;
  }

  /** Robust empty-check that handles checkboxes, radio groups, and
   *  selects whose placeholder option has a non-empty value attribute. */
  function isFieldEmpty(el: Element): boolean {
    if (el instanceof HTMLInputElement) {
      if (el.type === "checkbox") return !el.checked;
      if (el.type === "radio") {
        // For a radio, the GROUP is empty iff none in the group are
        // checked. Scope to the form when one exists, else to the
        // field's own root (Document or ShadowRoot) — falling back to
        // `document` would miss peers inside a closed-over shadow tree.
        if (!el.name) return !el.checked;
        const scope: ParentNode =
          el.form ?? (el.getRootNode() as Document | ShadowRoot);
        try {
          const group = scope.querySelectorAll(
            `input[type="radio"][name="${CSS.escape(el.name)}"]`,
          );
          return !Array.from(group).some(
            (r) => (r as HTMLInputElement).checked,
          );
        } catch {
          return !el.checked;
        }
      }
      if (el.type === "file") return el.files == null || el.files.length === 0;
      return !el.value.trim();
    }
    if (el instanceof HTMLSelectElement) {
      // Selects often have a placeholder <option value="">Select…</option>;
      // empty `value` is the canonical "nothing chosen" signal.
      return !el.value;
    }
    if (el instanceof HTMLTextAreaElement) return !el.value.trim();
    return false;
  }

  /** Skip elements that are visually hidden, off-screen, disabled, or
   *  not user-editable. We use bounding rect rather than offsetParent
   *  because some libraries position fields via transforms that null
   *  offsetParent but still render the input. */
  function isVisibleEditable(el: Element): boolean {
    if (
      !(
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      )
    ) {
      return false;
    }
    if (el.disabled) return false;
    if (
      (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
      el.readOnly
    ) {
      return false;
    }
    // Excluded input types — submit/buttons can't be "missing input",
    // hidden is invisible by definition.
    if (el instanceof HTMLInputElement) {
      const t = (el.type || "").toLowerCase();
      if (
        t === "hidden" ||
        t === "submit" ||
        t === "button" ||
        t === "reset" ||
        t === "image"
      ) {
        return false;
      }
    }
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    const cs = window.getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") return false;
    return true;
  }

  /** Walk every managed root + the main document looking for empty
   *  required fields, paint them, and return how many distinct ones
   *  are missing (radio groups counted once). */
  function validateRequiredFields(): number {
    if (extensionDisabled) return 0;
    if (dealbreakerBlocked) return 0;
    clearRequiredHighlights();

    const roots: Array<Document | ShadowRoot> = [document];
    managedRoots.forEach((_entry, root) => {
      if (!roots.includes(root)) roots.push(root);
    });

    // Re-inject the keyframes/outline rule into every relevant scope —
    // document.head AND each ShadowRoot — because document-level CSS
    // does not penetrate shadow boundaries, and a field tagged inside
    // a shadow root would otherwise carry the attribute but not pulse.
    for (const root of roots) ensureRequiredHighlightStyle(root);

    // Dedup radio groups so a 4-button "Are you authorized to work?"
    // group registers as ONE missing field, not four.
    const seenRadioGroups = new Set<string>();
    let missing = 0;

    for (const root of roots) {
      deepQueryAll(root, "input, textarea, select").forEach((el) => {
        if (!isVisibleEditable(el)) return;
        if (!isFieldMarkedRequired(el)) return;
        if (!isFieldEmpty(el)) return;

        if (
          el instanceof HTMLInputElement &&
          el.type === "radio" &&
          el.name
        ) {
          const formId =
            el.form && el.form.id ? `f:${el.form.id}` : "doc";
          const key = `${formId}::${el.name}`;
          if (seenRadioGroups.has(key)) return;
          seenRadioGroups.add(key);
        }

        (el as HTMLElement).setAttribute(REQUIRED_HIGHLIGHT_ATTR, "");
        missing += 1;
      });
    }
    return missing;
  }

  /** Run a validation pass once the autofill queue actually drains.
   *
   *  The simulator types per-keystroke, so the queue can take seconds
   *  on long cover letters. A fixed setTimeout would either fire while
   *  fields were mid-type (false positives) or over-wait on small
   *  forms. Instead we tail off the live queue: chain a continuation
   *  onto whatever the queue currently is, then settle-debounce 250ms
   *  in case more enqueues land between the .then and the callback.
   *  A 4s wall-clock cap protects against a wedged simulator. */
  function scheduleRequiredFieldValidation(): void {
    if (requiredHighlightTimer) {
      clearTimeout(requiredHighlightTimer);
      requiredHighlightTimer = null;
    }
    const session = autoFillQueue;
    let fired = false;
    const fire = (): void => {
      if (fired) return;
      fired = true;
      if (requiredHighlightTimer) {
        clearTimeout(requiredHighlightTimer);
        requiredHighlightTimer = null;
      }
      try {
        const missing = validateRequiredFields();
        if (missing > 0) showRequiredFieldsToast(missing);
      } catch (err) {
        console.warn("[Universal Vault] required-field validation failed:", err);
      }
    };
    // Wall-clock fallback first: even if the queue never resolves
    // (shouldn't happen — every task is wrapped in .catch — but
    // defensive), don't strand the user without the warning. We track
    // the fallback handle separately so the queue-tail path can cancel
    // it the moment the queue actually settles, avoiding an orphan
    // 4-second wakeup that would no-op against the `fired` latch.
    let fallbackTimer: ReturnType<typeof setTimeout> | null = setTimeout(
      fire,
      4000,
    );
    requiredHighlightTimer = fallbackTimer;
    // Queue-tail path: when the current queue settles, debounce 250ms
    // for any straggler tasks the just-finished step may have enqueued
    // (e.g. processInput chains for newly-mounted fields).
    void session.finally(() => {
      if (fired) return;
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      requiredHighlightTimer = setTimeout(fire, 250);
    });
  }

  /** Live un-highlight: as soon as the user types/checks/picks something
   *  in a flagged field, drop the orange pulse on that field (and on the
   *  whole radio group when applicable) so the UI reflects their fix
   *  immediately rather than waiting for the next autofill pass.
   *
   *  Listener is delegated at the document root in capture phase so it
   *  catches events targeting nodes inside shadow trees too — `event.target`
   *  retargets to the shadow host outside the tree, so we use
   *  composedPath()[0] for the real target when available. */
  function installRequiredHighlightSelfClear(): void {
    const handler = (event: Event): void => {
      if (!event.isTrusted) return;
      const path =
        typeof event.composedPath === "function" ? event.composedPath() : [];
      const realTarget = (path[0] as Element | undefined) ?? (event.target as Element | null);
      if (!realTarget || !(realTarget instanceof Element)) return;
      if (!realTarget.hasAttribute(REQUIRED_HIGHLIGHT_ATTR)) {
        // Could be a sibling radio in the same group — un-highlight
        // peers if any one in the group becomes checked.
        if (
          realTarget instanceof HTMLInputElement &&
          realTarget.type === "radio" &&
          realTarget.name &&
          realTarget.checked
        ) {
          const scope: ParentNode =
            realTarget.form ??
            (realTarget.getRootNode() as Document | ShadowRoot);
          try {
            scope
              .querySelectorAll(
                `input[type="radio"][name="${CSS.escape(realTarget.name)}"][${REQUIRED_HIGHLIGHT_ATTR}]`,
              )
              .forEach((r) => r.removeAttribute(REQUIRED_HIGHLIGHT_ATTR));
          } catch {
            // ignore
          }
        }
        return;
      }
      // Re-evaluate emptiness — typing then deleting back to "" should
      // keep the highlight; only clear when the field is genuinely no
      // longer empty.
      if (!isFieldEmpty(realTarget)) {
        realTarget.removeAttribute(REQUIRED_HIGHLIGHT_ATTR);
      }
    };
    document.addEventListener("input", handler, true);
    document.addEventListener("change", handler, true);
  }

  /** Closed-shadow-DOM toast modeled on `showApplicationTrackedToast`,
   *  but with a warning palette and an action verb the user can act on. */
  function showRequiredFieldsToast(count: number): void {
    try {
      const host = document.createElement("div");
      host.style.cssText =
        "all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483646;";
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = `
        <style>
          @keyframes uv-in { from { opacity: 0; transform: translateY(8px) scale(.98) } to { opacity: 1; transform: none } }
          @keyframes uv-out { to { opacity: 0; transform: translateY(8px) scale(.98) } }
          .t {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            min-width: 260px; max-width: 380px;
            padding: 10px 12px;
            border-radius: 10px;
            background: linear-gradient(180deg, hsl(20 60% 10%) 0%, hsl(20 50% 12%) 100%);
            border: 1px solid hsl(24 80% 30%);
            color: hsl(30 50% 96%);
            font-size: 13px; line-height: 1.4;
            box-shadow: 0 10px 30px -8px rgba(0,0,0,.6),
                        0 0 0 1px hsl(24 95% 53% / .25),
                        0 12px 28px -10px hsl(24 95% 53% / .45);
            display: flex; align-items: flex-start; gap: 10px;
            animation: uv-in 220ms cubic-bezier(.16,1,.3,1);
          }
          .t.leave { animation: uv-out 180ms ease forwards; }
          .icon {
            width: 18px; height: 18px; flex-shrink: 0;
            display: inline-flex; align-items: center; justify-content: center;
            border-radius: 6px; margin-top: 1px;
            background: hsl(24 95% 53% / .22);
            color: hsl(30 95% 70%);
          }
          .body { flex: 1; min-width: 0; }
          .title { font-weight: 600; }
          .desc { margin-top: 2px; color: hsl(30 30% 80%); font-size: 12px; }
          .close {
            all: unset; cursor: pointer; color: hsl(30 30% 80%);
            width: 20px; height: 20px; border-radius: 6px; flex-shrink: 0;
            display: inline-flex; align-items: center; justify-content: center;
          }
          .close:hover { background: hsl(24 80% 25%); color: hsl(30 50% 96%); }
        </style>
        <div class="t" role="status" aria-live="polite">
          <span class="icon">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 9v4"/><path d="M12 17h.01"/>
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
            </svg>
          </span>
          <div class="body">
            <div class="title"></div>
            <div class="desc">Highlighted fields need your manual input before submitting.</div>
          </div>
          <button class="close" type="button" aria-label="Dismiss">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
          </button>
        </div>
      `;
      const titleEl = root.querySelector(".title");
      if (titleEl) {
        titleEl.textContent =
          count === 1
            ? "1 field requires your manual input"
            : `${count} fields require your manual input`;
      }
      const target = document.documentElement || document.body;
      if (!target) return;
      target.appendChild(host);

      let dismissed = false;
      const dismiss = (): void => {
        if (dismissed) return;
        dismissed = true;
        const t = root.querySelector(".t");
        t?.classList.add("leave");
        setTimeout(() => host.remove(), 220);
      };
      root.querySelector(".close")?.addEventListener("click", dismiss);
      // Longer auto-timeout than the success toast — the user actually
      // needs to read this one and look up at the form.
      setTimeout(dismiss, 6000);
    } catch (err) {
      console.warn("[Universal Vault] required-field toast failed:", err);
    }
  }

  /** Workday and similar SPA forms swap pages via history.pushState without
   *  a full reload. Hook navigation events so we re-attempt auto-fill when
   *  the URL changes — the MutationObserver catches new fields too, but a
   *  navigation tick is more reliable for "Next" button transitions. */
  function watchNavigation(): void {
    const sweep = () => {
      // Re-evaluate dealbreakers BEFORE the first auto-fill sweep —
      // ordering matters: a route change from a passing job page to
      // a failing one must flip `dealbreakerBlocked` before any
      // auto-fill walks the new page's inputs.
      setTimeout(() => evaluateDealbreakers(), 250);
      // Re-evaluate the progress HUD on each nav. Workday's "Next"
      // pushes a new history entry, Greenhouse swaps in place — we
      // catch the latter via the MutationObserver, but a stale HUD
      // from the previous URL must clear immediately on nav.
      setTimeout(() => evaluateProgress(), 300);
      // SPA route changes are how Workday/Greenhouse reach their
      // success page — re-scan for post-submission confirmation
      // on every nav so we patch the row even without a full reload.
      setTimeout(() => scanForPostSubmission(), 600);
      if (!autoFillEnabled) return;
      // Defer further so the new page's inputs have time to mount
      // AND the dealbreaker evaluation above has settled.
      setTimeout(() => autoFillAllMatched(), 500);
      setTimeout(() => autoFillAllMatched(), 1200);
    };
    window.addEventListener("popstate", sweep);
    window.addEventListener("hashchange", sweep);
    // Some sites (or other extensions) freeze or redefine history methods
    // with non-writable descriptors. Check before assigning so we never
    // throw into the host page's console.
    const wrap = (method: "pushState" | "replaceState") => {
      try {
        const proto = Object.getPrototypeOf(history) as History;
        const desc =
          Object.getOwnPropertyDescriptor(history, method) ??
          Object.getOwnPropertyDescriptor(proto, method);
        if (desc && desc.writable === false && desc.configurable === false) {
          return;
        }
        const original = history[method];
        if (typeof original !== "function") return;
        history[method] = function patched(
          this: History,
          ...args: Parameters<typeof original>
        ) {
          const result = original.apply(this, args);
          sweep();
          return result;
        } as typeof original;
      } catch {
        // ignore — best-effort patch
      }
    };
    wrap("pushState");
    wrap("replaceState");
  }

  function loadVault(): Promise<void> {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage?.local) {
        resolve();
        return;
      }
      chrome.storage.local.get([STORAGE_KEY], (result) => {
        vault = (result[STORAGE_KEY] as VaultData) ?? null;
        resolve();
      });
    });
  }

  let customQAPairs: CustomQA[] = [];

  async function loadCustomQAIntoCache(): Promise<void> {
    try {
      customQAPairs = await loadCustomQA();
    } catch {
      customQAPairs = [];
    }
  }

  function tryFillFromCustomQA(
    el: HTMLInputElement | HTMLTextAreaElement,
  ): boolean {
    if (customQAPairs.length === 0) return false;
    const label = getFieldLabelText(el);
    if (!label) return false;
    const result = findBestQAMatch(label, customQAPairs);
    if (!result) return false;

    // Only auto-fill when the field is empty so we never trample over
    // something the user already typed.
    if (!el.value) {
      enqueueAutoFill(el, result.pair.answer);
    }
    el.setAttribute(PROCESSED_ATTR, "matched");
    el.setAttribute("data-uv-source", "custom-qa");
    el.setAttribute("data-uv-qa-id", result.pair.id);
    return true;
  }

  function resetProcessing(): void {
    const roots: Array<Document | ShadowRoot> = [document];
    managedRoots.forEach((_host, root) => {
      if (!roots.includes(root)) roots.push(root);
    });
    roots.forEach((root) => {
      deepQueryAll(root, `[${PROCESSED_ATTR}]`).forEach((el) => {
        el.removeAttribute(PROCESSED_ATTR);
        el.removeAttribute("data-uv-category");
        el.removeAttribute("data-uv-field");
        el.removeAttribute("data-uv-ai");
        el.removeAttribute("data-uv-source");
        el.removeAttribute("data-uv-qa-id");
      });
    });
  }

  function watchStorage(): void {
    if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && STORAGE_KEY in changes) {
        vault = (changes[STORAGE_KEY].newValue as VaultData) ?? null;
        resetProcessing();
        scanPage();
        if (autoFillEnabled) autoFillAllMatched();
        return;
      }
      // Sync the session-scoped auto-fill flag across same-origin frames /
      // tabs so opting in one place takes effect everywhere immediately.
      if (area === "session" && SESSION_AUTOFILL_KEY in changes) {
        const next = decodeAutoFillFlag(
          changes[SESSION_AUTOFILL_KEY].newValue,
        );
        const wasEnabled = autoFillEnabled;
        autoFillEnabled = next;
        if (next && !wasEnabled) autoFillAllMatched();
      }
    });
  }

  function watchDom(): void {
    observeRoot(document);
  }

  function watchViewport(): void {
    let raf: number | null = null;
    const onScrollOrResize = () => {
      if (raf !== null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        repositionIfActive();
      });
    };
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
  }

  /** Apply the latest privacy settings to module-level state. Sets
   *  `extensionDisabled` if the current host is blacklisted and refreshes
   *  the per-category exclusion set. Returns true when the disabled
   *  state actually flipped, so callers can decide whether to do a full
   *  teardown / re-scan. */
  /** Best-effort top-frame hostname for blacklist checks. Content scripts
   *  run per-frame; if a banking page embeds a third-party iframe, that
   *  iframe's content script would only see its own host. We use
   *  `location.ancestorOrigins` (Chrome) to find the top origin and
   *  blacklist the WHOLE tab when the top-level host is blacklisted —
   *  matching the user's expectation of "fully disabled on this site". */
  function getTopHost(): string {
    try {
      const ancestors = (location as Location & {
        ancestorOrigins?: DOMStringList;
      }).ancestorOrigins;
      if (ancestors && ancestors.length > 0) {
        const topOrigin = ancestors[ancestors.length - 1];
        if (topOrigin) return new URL(topOrigin).hostname;
      }
    } catch {
      // ignore — fall through
    }
    try {
      // Same-origin top — readable; cross-origin throws.
      return window.top?.location.hostname ?? location.hostname;
    } catch {
      return location.hostname;
    }
  }

  function applyPrivacy(settings: PrivacySettings): boolean {
    const wasDisabled = extensionDisabled;
    const myHost = location.hostname;
    const topHost = getTopHost();
    extensionDisabled =
      isHostBlacklisted(myHost, settings.domainBlacklist) ||
      isHostBlacklisted(topHost, settings.domainBlacklist);
    excludedSensitive = new Set(settings.excludedSensitive);
    privacyLoaded = true;
    return wasDisabled !== extensionDisabled;
  }

  function watchPrivacy(): void {
    watchPrivacySettings((next) => {
      const flipped = applyPrivacy(next);
      if (extensionDisabled) {
        // User just blacklisted this host (or a parent domain). Hide any
        // visible UI immediately and stop further autofill. We don't
        // detach existing listeners — they short-circuit on the flag.
        try {
          if (containerEl) containerEl.removeAttribute("data-visible");
          if (aiContainerEl) aiContainerEl.removeAttribute("data-visible");
          hideGhost();
          autoFillEnabled = false;
          // Stop any in-flight typing simulator immediately so we
          // don't keep injecting characters into a field after the
          // user has revoked consent.
          abortAllTyping();
          // Tear down the outreach panel: it must not remain visible
          // (let alone callable) on a now-blacklisted host. Any
          // in-flight FIND_CONTACTS/DRAFT_OUTREACH dispatches still
          // running in the background SW will land on a no-op render
          // path because we null out the body el here.
          teardownOutreachPanel();
          // Same reasoning for the dealbreaker banner: a host the
          // user just blacklisted must not retain any visible
          // extension UI, including the warning chrome.
          teardownDealbreakerBanner();
          dealbreakerBlocked = false;
          // Same-host disable must also tear down the progress HUD
          // so a blacklisted page retains zero extension UI — and
          // disconnect the body-scope MutationObserver so we stop
          // paying its rAF + scrapePage cost on a blacklisted host.
          teardownProgressHud();
          disconnectProgressObserver();
        } catch {
          // ignore — hiding is best-effort
        }
        return;
      }
      // Either the host was un-blacklisted, or the sensitive-category
      // exclusion list changed. Re-evaluate every input on the page so
      // newly-excluded fields stop showing UI and newly-included fields
      // start showing it.
      resetProcessing();
      // Re-check dealbreakers — a host that was un-blacklisted
      // might now need its banner restored.
      evaluateDealbreakers();
      // Same for the progress HUD — re-light it on un-blacklist
      // (or on a category change that flips the page to "jobs").
      // Re-attach the observer too: disconnectProgressObserver()
      // ran when the host was previously blacklisted.
      evaluateProgress();
      watchProgressMutations();
      scanPage();
      if (flipped && autoFillEnabled) autoFillAllMatched();
    });
  }

  async function init(): Promise<void> {
    // Privacy settings load FIRST so the domain-blacklist check can
    // short-circuit the entire init flow before we touch the DOM. This
    // is the user's contract: a blacklisted bank/medical/etc. host sees
    // no DOM scanning, no UI injection, nothing.
    const privacy = await loadPrivacySettings();
    applyPrivacy(privacy);
    if (extensionDisabled) {
      // Still subscribe to changes so the user can un-blacklist a host
      // and have us light up on the next reload (or sooner — see the
      // watchPrivacy re-scan path).
      watchPrivacy();
      return;
    }
    await Promise.all([
      loadVault(),
      loadCustomQAIntoCache(),
      loadAutoFillFlag(),
      loadDealbreakers().then((next) => {
        dealbreakerPrefs = next;
      }),
    ]);
    injectStyles();
    buildButton();
    buildAiButton();
    // Evaluate dealbreakers BEFORE scanPage so the per-field
    // `enqueueAutoFill` decisions inside processInput see the
    // correct `dealbreakerBlocked` value, and BEFORE the
    // `autoFillEnabled` block below can sweep the page.
    evaluateDealbreakers();
    // Progress HUD: piggybacks on the privacy / dealbreaker /
    // jobs-only gates. Must run AFTER evaluateDealbreakers() so the
    // dealbreakerBlocked check inside short-circuits correctly on
    // a page that fails dealbreakers.
    evaluateProgress();
    watchProgressMutations();
    // Post-submission scan: if this page load is the ATS's Thank
    // You / Application Received landing for a recently-tracked
    // submission, patch the row with the scraped confirmation #.
    // Defer slightly so SPA shells finish hydrating their text.
    setTimeout(() => scanForPostSubmission(), 600);
    scanPage();
    // Outreach panel: shown only on jobs/rentals/startups pages, dismissed
    // per-host. Runs after scanPage so any DOM mutations from autofill
    // can't race with our floating widget injection.
    void setupOutreachPanel();
    // If the user already opted in earlier this session (e.g. they clicked
    // Autofill on page 1 of a Workday flow and the form just navigated to
    // page 2), silently fill the new page now without waiting for hover.
    if (autoFillEnabled) {
      autoFillAllMatched();
    }
    watchDom();
    watchStorage();
    watchPrivacy();
    watchDealbreakerPrefs();
    watchNavigation();
    installRequiredHighlightSelfClear();
    watchCustomQA((pairs) => {
      customQAPairs = pairs;
      resetProcessing();
      scanPage();
    });
    watchViewport();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  // -------------------------------------------------------------------------
  // Outreach panel — floating "Find Contact" widget
  // -------------------------------------------------------------------------
  //
  // Lives in a CLOSED shadow root anchored at the bottom-right of the
  // viewport. Only mounts when the page scrapes as a job/rental/startup
  // listing; per-host dismissals persist in chrome.storage.local so a
  // user who hides it on a given site stays hidden across reloads.
  //
  // Two RPCs to the background script:
  //   FIND_CONTACTS  → AI-suggested decision-makers (names + roles)
  //   DRAFT_OUTREACH → personalized cold-email draft for a chosen contact
  //
  // Both reuse the user's BYO OpenAI/Anthropic key already configured for
  // the existing AI button — no new credentials, no new host permissions.

  type OutreachContact = { name: string; role: string; rationale: string };
  type OutreachDomainType = "Job" | "Rental" | "Startup";

  type OutreachState =
    | { kind: "idle" }
    | { kind: "finding" }
    | {
        kind: "contacts";
        contacts: OutreachContact[];
        searchUrl?: string;
      }
    | {
        kind: "drafting";
        contact: OutreachContact;
        contacts: OutreachContact[];
        searchUrl?: string;
      }
    | {
        kind: "draft";
        contact: OutreachContact;
        contacts: OutreachContact[];
        searchUrl?: string;
        text: string;
      }
    | {
        kind: "error";
        message: string;
        searchUrl?: string;
        contacts?: OutreachContact[];
      };

  const OUTREACH_DISMISSED_KEY = "uv_outreach_dismissed_hosts";
  let outreachHostEl: HTMLDivElement | null = null;
  let outreachShadow: ShadowRoot | null = null;
  let outreachBodyEl: HTMLDivElement | null = null;
  let outreachCollapsed = true;
  let outreachState: OutreachState = { kind: "idle" };
  let outreachDomainType: OutreachDomainType = "Job";
  let outreachOrgHint = "";

  function escapeHtml(s: string): string {
    return s.replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c] ?? c,
    );
  }

  async function isOutreachDismissed(host: string): Promise<boolean> {
    try {
      const stored = await chrome.storage.local.get([OUTREACH_DISMISSED_KEY]);
      const list = stored[OUTREACH_DISMISSED_KEY];
      return Array.isArray(list) && list.includes(host);
    } catch {
      return false;
    }
  }

  async function markOutreachDismissed(host: string): Promise<void> {
    try {
      const stored = await chrome.storage.local.get([OUTREACH_DISMISSED_KEY]);
      const prev = stored[OUTREACH_DISMISSED_KEY];
      const list = Array.isArray(prev) ? (prev as string[]) : [];
      if (!list.includes(host)) list.push(host);
      await chrome.storage.local.set({ [OUTREACH_DISMISSED_KEY]: list });
    } catch {
      // ignore
    }
  }

  function buildCurrentRequirementsText(): string | undefined {
    try {
      const scraped = scrapePage();
      const text = scraped.requirementsText;
      return typeof text === "string" && text.trim() ? text : undefined;
    } catch {
      return undefined;
    }
  }

  async function setupOutreachPanel(): Promise<void> {
    // Privacy gate: never show on blacklisted hosts. The init() flow
    // bails before calling us when extensionDisabled is true, but
    // double-check in case applyPrivacy flips later.
    if (!privacyLoaded || extensionDisabled) return;
    if (outreachHostEl) return;

    let scraped: ReturnType<typeof scrapePage>;
    try {
      scraped = scrapePage();
    } catch {
      return;
    }
    const domainType: OutreachDomainType | null =
      scraped.category === "jobs"
        ? "Job"
        : scraped.category === "rentals"
          ? "Rental"
          : scraped.category === "startups"
            ? "Startup"
            : null;
    if (!domainType) return;

    const dismissed = await isOutreachDismissed(location.host);
    if (dismissed) return;

    // Re-check privacy state AFTER the async dismissal lookup. If the
    // user blacklisted this host while we were awaiting storage, we
    // must not inject the panel.
    if (!privacyLoaded || extensionDisabled) return;

    outreachDomainType = domainType;
    outreachOrgHint = extractCompanyOrPropertyName(domainType);

    // Closed shadow root — page scripts can see the host element but
    // can't read our DOM/styles via .shadowRoot, matching the ghost
    // overlay's privacy posture.
    outreachHostEl = document.createElement("div");
    outreachHostEl.id = "uv-outreach-host";
    outreachHostEl.style.cssText =
      "all: initial; position: fixed; bottom: 16px; right: 16px; z-index: 2147483646;";
    outreachShadow = outreachHostEl.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .uv-outreach {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        color: #1f2937;
        font-size: 13px;
        line-height: 1.4;
      }
      .uv-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
        color: #fff;
        border: none;
        border-radius: 999px;
        padding: 8px 14px;
        font-weight: 600;
        font-size: 13px;
        box-shadow: 0 4px 12px rgba(99, 102, 241, 0.35);
        cursor: pointer;
      }
      .uv-pill:hover { filter: brightness(1.05); }
      .uv-pill svg { width: 14px; height: 14px; }
      .uv-panel {
        background: #fff;
        border: 1px solid #e5e7eb;
        border-radius: 12px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
        width: 340px;
        max-height: 520px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
      }
      .uv-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 12px;
        background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
        color: #fff;
      }
      .uv-head-title { font-weight: 600; font-size: 13px; display: flex; gap: 6px; align-items: center; }
      .uv-head-actions { display: flex; gap: 4px; }
      .uv-icon-btn {
        all: unset;
        cursor: pointer;
        width: 24px;
        height: 24px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 6px;
        color: #fff;
        opacity: 0.85;
      }
      .uv-icon-btn:hover { background: rgba(255,255,255,0.18); opacity: 1; }
      .uv-body { padding: 12px; overflow-y: auto; }
      .uv-org { font-size: 12px; color: #6b7280; margin-bottom: 10px; }
      .uv-org strong { color: #111827; }
      .uv-primary {
        all: unset;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        width: 100%;
        background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
        color: #fff;
        border-radius: 8px;
        padding: 9px 12px;
        font-weight: 600;
        cursor: pointer;
        box-sizing: border-box;
      }
      .uv-primary[disabled] { opacity: 0.6; cursor: not-allowed; }
      .uv-primary:hover:not([disabled]) { filter: brightness(1.05); }
      .uv-secondary {
        all: unset;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        background: #f3f4f6;
        color: #374151;
        border-radius: 6px;
        padding: 6px 10px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        box-sizing: border-box;
      }
      .uv-secondary:hover { background: #e5e7eb; }
      .uv-link {
        color: #6366f1;
        text-decoration: none;
        font-size: 12px;
        font-weight: 500;
      }
      .uv-link:hover { text-decoration: underline; }
      .uv-card {
        border: 1px solid #e5e7eb;
        border-radius: 8px;
        padding: 10px;
        margin-bottom: 8px;
        background: #fafafa;
      }
      .uv-card-name { font-weight: 600; font-size: 13px; color: #111827; }
      .uv-card-role { font-size: 12px; color: #4b5563; margin-top: 2px; }
      .uv-card-rationale { font-size: 11px; color: #6b7280; margin-top: 6px; line-height: 1.4; }
      .uv-card-actions { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
      .uv-spinner {
        width: 14px; height: 14px;
        border: 2px solid rgba(255,255,255,0.4);
        border-top-color: #fff;
        border-radius: 50%;
        animation: uv-spin 0.7s linear infinite;
        display: inline-block;
      }
      @keyframes uv-spin { to { transform: rotate(360deg); } }
      .uv-error {
        background: #fef2f2;
        border: 1px solid #fecaca;
        color: #991b1b;
        border-radius: 6px;
        padding: 8px 10px;
        font-size: 12px;
        margin-bottom: 8px;
      }
      .uv-disclaimer {
        font-size: 11px;
        color: #6b7280;
        margin-top: 8px;
        padding: 6px 8px;
        background: #fef3c7;
        border-radius: 6px;
        border: 1px solid #fde68a;
      }
      .uv-textarea {
        all: unset;
        display: block;
        box-sizing: border-box;
        width: 100%;
        min-height: 140px;
        padding: 10px;
        border: 1px solid #d1d5db;
        border-radius: 8px;
        font-family: inherit;
        font-size: 12px;
        line-height: 1.5;
        color: #111827;
        background: #fff;
        white-space: pre-wrap;
        resize: vertical;
      }
      .uv-row { display: flex; gap: 6px; margin-top: 8px; }
      .uv-row > * { flex: 1; }
    `;
    outreachShadow.appendChild(style);

    const root = document.createElement("div");
    root.className = "uv-outreach";
    outreachShadow.appendChild(root);

    outreachBodyEl = root;
    renderOutreach();

    document.documentElement.appendChild(outreachHostEl);
  }

  function renderOutreach(): void {
    if (!outreachBodyEl) return;
    if (outreachCollapsed) {
      outreachBodyEl.innerHTML = `
        <button class="uv-pill" type="button" data-action="expand" aria-label="Find a contact for this listing">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
            <circle cx="8.5" cy="7" r="4"/>
            <line x1="20" y1="8" x2="20" y2="14"/>
            <line x1="23" y1="11" x2="17" y2="11"/>
          </svg>
          Find contact
        </button>
      `;
      const expandBtn = outreachBodyEl.querySelector(
        '[data-action="expand"]',
      ) as HTMLButtonElement | null;
      expandBtn?.addEventListener("click", () => {
        outreachCollapsed = false;
        renderOutreach();
      });
      return;
    }

    const head = `
      <div class="uv-head">
        <div class="uv-head-title">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
            <circle cx="8.5" cy="7" r="4"/>
          </svg>
          Outreach
        </div>
        <div class="uv-head-actions">
          <button class="uv-icon-btn" type="button" data-action="collapse" aria-label="Minimize">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
          <button class="uv-icon-btn" type="button" data-action="dismiss" aria-label="Dismiss for this site">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
          </button>
        </div>
      </div>
    `;

    const orgLine = `<div class="uv-org">For <strong>${escapeHtml(outreachOrgHint || location.hostname)}</strong></div>`;

    let body = "";
    switch (outreachState.kind) {
      case "idle":
        body = `
          ${orgLine}
          <button class="uv-primary" type="button" data-action="find">Find Contacts</button>
          <div class="uv-disclaimer">
            We use AI to suggest likely decision-makers. Always verify on LinkedIn before reaching out.
          </div>
        `;
        break;
      case "finding":
        body = `
          ${orgLine}
          <button class="uv-primary" type="button" disabled>
            <span class="uv-spinner"></span>Searching for contacts…
          </button>
        `;
        break;
      case "contacts": {
        const cards = outreachState.contacts
          .map(
            (c, i) => `
              <div class="uv-card" data-contact-index="${i}">
                <div class="uv-card-name">${escapeHtml(c.name)}</div>
                <div class="uv-card-role">${escapeHtml(c.role)}</div>
                ${c.rationale ? `<div class="uv-card-rationale">${escapeHtml(c.rationale)}</div>` : ""}
                <div class="uv-card-actions">
                  <button class="uv-secondary" type="button" data-action="draft" data-contact-index="${i}">Draft Message</button>
                  <a class="uv-link" target="_blank" rel="noopener noreferrer" href="${buildLinkedInSearch(c)}">LinkedIn ↗</a>
                </div>
              </div>
            `,
          )
          .join("");
        const verifyLink = outreachState.searchUrl
          ? `<a class="uv-link" target="_blank" rel="noopener noreferrer" href="${escapeHtml(outreachState.searchUrl)}">Verify with Google ↗</a>`
          : "";
        body = `
          ${orgLine}
          ${cards}
          <div class="uv-row">
            <button class="uv-secondary" type="button" data-action="find">Refresh</button>
            ${verifyLink ? `<span style="display:flex;align-items:center;justify-content:center;">${verifyLink}</span>` : ""}
          </div>
          <div class="uv-disclaimer">AI-generated guesses. Always verify before sending.</div>
        `;
        break;
      }
      case "drafting":
        body = `
          ${orgLine}
          <div class="uv-card">
            <div class="uv-card-name">${escapeHtml(outreachState.contact.name)}</div>
            <div class="uv-card-role">${escapeHtml(outreachState.contact.role)}</div>
          </div>
          <button class="uv-primary" type="button" disabled>
            <span class="uv-spinner"></span>Drafting message…
          </button>
        `;
        break;
      case "draft":
        body = `
          ${orgLine}
          <div class="uv-card">
            <div class="uv-card-name">${escapeHtml(outreachState.contact.name)}</div>
            <div class="uv-card-role">${escapeHtml(outreachState.contact.role)}</div>
          </div>
          <textarea class="uv-textarea" data-role="draft-text">${escapeHtml(outreachState.text)}</textarea>
          <div class="uv-row">
            <button class="uv-secondary" type="button" data-action="copy">Copy</button>
            <button class="uv-secondary" type="button" data-action="regenerate">Regenerate</button>
            <button class="uv-secondary" type="button" data-action="back">Back</button>
          </div>
        `;
        break;
      case "error":
        body = `
          ${orgLine}
          <div class="uv-error">${escapeHtml(outreachState.message)}</div>
          ${
            outreachState.searchUrl
              ? `<a class="uv-link" target="_blank" rel="noopener noreferrer" href="${escapeHtml(outreachState.searchUrl)}">Search Google manually ↗</a>`
              : ""
          }
          <div class="uv-row">
            <button class="uv-secondary" type="button" data-action="find">Try again</button>
            ${
              outreachState.contacts && outreachState.contacts.length > 0
                ? `<button class="uv-secondary" type="button" data-action="back-contacts">Back</button>`
                : ""
            }
          </div>
        `;
        break;
    }

    outreachBodyEl.innerHTML = `<div class="uv-panel">${head}<div class="uv-body">${body}</div></div>`;
    bindOutreachActions();
  }

  function buildLinkedInSearch(c: OutreachContact): string {
    const q =
      c.name && !/^unknown/i.test(c.name)
        ? `${c.name} ${outreachOrgHint}`
        : `${c.role} ${outreachOrgHint}`;
    return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(q)}`;
  }

  function bindOutreachActions(): void {
    if (!outreachBodyEl) return;
    outreachBodyEl
      .querySelectorAll<HTMLElement>("[data-action]")
      .forEach((el) => {
        el.addEventListener("click", (e) => {
          const action = (e.currentTarget as HTMLElement).dataset.action;
          const idxStr = (e.currentTarget as HTMLElement).dataset.contactIndex;
          const idx = idxStr !== undefined ? Number(idxStr) : -1;
          handleOutreachAction(action ?? "", idx);
        });
      });
  }

  function teardownOutreachPanel(): void {
    try {
      outreachHostEl?.remove();
    } catch {
      // ignore
    }
    outreachHostEl = null;
    outreachShadow = null;
    outreachBodyEl = null;
    outreachState = { kind: "idle" };
    outreachCollapsed = true;
  }

  function isOutreachAllowed(): boolean {
    return privacyLoaded && !extensionDisabled;
  }

  async function handleOutreachAction(
    action: string,
    contactIndex: number,
  ): Promise<void> {
    // Continuous privacy gate: even after the panel is mounted, every
    // user action must re-check the blacklist. Without this, a user
    // who blacklists the host with the panel open could still trigger
    // an LLM call by clicking Find Contacts / Draft Message before
    // watchPrivacy's teardown runs.
    if (!isOutreachAllowed() && action !== "dismiss" && action !== "collapse") {
      teardownOutreachPanel();
      return;
    }
    switch (action) {
      case "collapse":
        outreachCollapsed = true;
        renderOutreach();
        return;
      case "dismiss":
        await markOutreachDismissed(location.host);
        outreachHostEl?.remove();
        outreachHostEl = null;
        outreachShadow = null;
        outreachBodyEl = null;
        return;
      case "find":
        await runFindContacts();
        return;
      case "draft": {
        const list =
          outreachState.kind === "contacts" ||
          outreachState.kind === "draft" ||
          outreachState.kind === "drafting"
            ? outreachState.contacts
            : [];
        const contact = list[contactIndex];
        if (!contact) return;
        await runDraftOutreach(contact);
        return;
      }
      case "regenerate":
        if (outreachState.kind === "draft") {
          await runDraftOutreach(outreachState.contact);
        }
        return;
      case "back":
        if (outreachState.kind === "draft") {
          outreachState = {
            kind: "contacts",
            contacts: outreachState.contacts,
            searchUrl: outreachState.searchUrl,
          };
          renderOutreach();
        }
        return;
      case "back-contacts":
        if (
          outreachState.kind === "error" &&
          outreachState.contacts &&
          outreachState.contacts.length > 0
        ) {
          outreachState = {
            kind: "contacts",
            contacts: outreachState.contacts,
            searchUrl: outreachState.searchUrl,
          };
          renderOutreach();
        }
        return;
      case "copy":
        if (outreachState.kind === "draft" && outreachBodyEl) {
          // Read from the textarea so any user edits are copied.
          const ta = outreachBodyEl.querySelector(
            '[data-role="draft-text"]',
          ) as HTMLTextAreaElement | null;
          const text = ta?.value ?? outreachState.text;
          try {
            await navigator.clipboard.writeText(text);
            flashCopied();
          } catch {
            // Fallback: select + execCommand for restricted contexts.
            try {
              ta?.select();
              document.execCommand("copy");
              flashCopied();
            } catch {
              // ignore
            }
          }
        }
        return;
    }
  }

  function flashCopied(): void {
    if (!outreachBodyEl) return;
    const btn = outreachBodyEl.querySelector(
      '[data-action="copy"]',
    ) as HTMLButtonElement | null;
    if (!btn) return;
    const original = btn.textContent;
    btn.textContent = "Copied!";
    setTimeout(() => {
      if (btn) btn.textContent = original;
    }, 1200);
  }

  async function runFindContacts(): Promise<void> {
    if (!isOutreachAllowed()) {
      teardownOutreachPanel();
      return;
    }
    outreachState = { kind: "finding" };
    renderOutreach();
    try {
      const response: {
        ok: boolean;
        contacts?: OutreachContact[];
        searchUrl?: string;
        error?: string;
      } = await chrome.runtime.sendMessage({
        type: "FIND_CONTACTS",
        orgHint: outreachOrgHint || location.hostname,
        pageUrl: location.href,
        pageTitle: document.title,
        domainType: outreachDomainType,
        requirementsText: buildCurrentRequirementsText(),
      });
      if (!response?.ok || !response.contacts) {
        outreachState = {
          kind: "error",
          message: response?.error || "Couldn't find contacts.",
          searchUrl: response?.searchUrl,
        };
      } else {
        outreachState = {
          kind: "contacts",
          contacts: response.contacts,
          searchUrl: response.searchUrl,
        };
      }
    } catch (err) {
      outreachState = {
        kind: "error",
        message: err instanceof Error ? err.message : String(err),
      };
    }
    renderOutreach();
  }

  async function runDraftOutreach(contact: OutreachContact): Promise<void> {
    if (!isOutreachAllowed()) {
      teardownOutreachPanel();
      return;
    }
    const carry =
      outreachState.kind === "contacts" ||
      outreachState.kind === "drafting" ||
      outreachState.kind === "draft"
        ? {
            contacts: outreachState.contacts,
            searchUrl: outreachState.searchUrl,
          }
        : { contacts: [contact] as OutreachContact[], searchUrl: undefined };
    outreachState = {
      kind: "drafting",
      contact,
      contacts: carry.contacts,
      searchUrl: carry.searchUrl,
    };
    renderOutreach();
    try {
      const response: { ok: boolean; text?: string; error?: string } =
        await chrome.runtime.sendMessage({
          type: "DRAFT_OUTREACH",
          contactName: contact.name,
          contactRole: contact.role,
          orgHint: outreachOrgHint || location.hostname,
          pageUrl: location.href,
          pageTitle: document.title,
          domainType: outreachDomainType,
          requirementsText: buildCurrentRequirementsText(),
        });
      if (!response?.ok || !response.text) {
        outreachState = {
          kind: "error",
          message: response?.error || "Couldn't draft a message.",
          contacts: carry.contacts,
          searchUrl: carry.searchUrl,
        };
      } else {
        outreachState = {
          kind: "draft",
          contact,
          contacts: carry.contacts,
          searchUrl: carry.searchUrl,
          text: response.text,
        };
      }
    } catch (err) {
      outreachState = {
        kind: "error",
        message: err instanceof Error ? err.message : String(err),
        contacts: carry.contacts,
        searchUrl: carry.searchUrl,
      };
    }
    renderOutreach();
  }

  // -------------------------------------------------------------------------
  // Page analyzer — scrapes the current listing and answers ANALYZE_PAGE
  // requests from the popup.
  // -------------------------------------------------------------------------

  function detectCategory(text: string): PageCategory {
    const host = location.hostname;
    const lowerText = text.toLowerCase();

    const hostAndPath = host + location.pathname;
    if (
      /(greenhouse|lever\.co|ashbyhq|workday|jobvite|smartrecruiters|indeed|glassdoor|wellfound|angel\.co)/.test(
        host,
      ) ||
      /linkedin\.com\/jobs/.test(hostAndPath)
    ) {
      return "jobs";
    }
    if (
      /(zillow|apartments\.com|redfin|streeteasy|trulia|hotpads|rent\.com|realtor\.com|padmapper)/.test(
        host,
      )
    ) {
      return "rentals";
    }

    const jobScore =
      Number(/\bresponsibilities\b/.test(lowerText)) +
      Number(/\bqualifications\b/.test(lowerText)) +
      Number(/\brequirements\b/.test(lowerText)) +
      Number(/\babout\s+the\s+role\b/.test(lowerText)) +
      Number(/\byears?\s+of\s+experience\b/.test(lowerText));
    const rentScore =
      Number(/\$[\d,]+\s*\/\s*(?:mo|month)\b/i.test(lowerText)) +
      Number(/\b(?:bed|bath|sqft|sq\.\s*ft)\b/.test(lowerText)) +
      Number(/\blease\b/.test(lowerText)) +
      Number(/\bsecurity\s+deposit\b/.test(lowerText));
    const vcScore =
      Number(/\bportfolio\b/.test(lowerText)) +
      Number(/\bcheck\s+size\b/.test(lowerText)) +
      Number(/\b(?:pre[\s-]?seed|seed|series\s*[ab])\b/.test(lowerText)) +
      Number(/\binvestors?\b/.test(lowerText) && /\bventure\b/.test(lowerText));

    if (jobScore >= 2 && jobScore >= rentScore && jobScore >= vcScore) {
      return "jobs";
    }
    if (rentScore >= 2 && rentScore >= jobScore && rentScore >= vcScore) {
      return "rentals";
    }
    if (vcScore >= 2 && vcScore >= jobScore && vcScore >= rentScore) {
      return "startups";
    }
    return "unknown";
  }

  function getMainText(): string {
    const candidates = [
      document.querySelector("main"),
      document.querySelector("[role='main']"),
      document.querySelector("article"),
      document.querySelector("#content"),
      document.querySelector("#main-content"),
      document.body,
    ];
    for (const el of candidates) {
      if (!el) continue;
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (text.length > 200) return text;
    }
    return (document.body?.textContent || "").replace(/\s+/g, " ").trim();
  }

  // Heading patterns that mark the top of a Requirements / Qualifications /
  // Description / Responsibilities section on a typical job listing. We
  // intentionally include short forms ("Skills", "Must have") and the
  // common phrasings used by Greenhouse/Lever/Workday/LinkedIn templates.
  // Length-gated to avoid matching prose that happens to contain the word
  // "requirements" mid-paragraph.
  const REQUIREMENTS_HEADING_RE =
    /^\s*(?:requirements?|required(?:\s+qualifications?)?|qualifications?|minimum\s+qualifications?|preferred\s+qualifications?|must[\s-]?haves?|nice[\s-]?to[\s-]?haves?|what\s+(?:you'?ll?|you\s+will)\s+(?:need|do|bring)|what\s+we'?re?\s+looking\s+for|responsibilit(?:y|ies)|skills(?:\s+(?:required|needed))?|(?:job\s+)?description|about\s+(?:the\s+)?role|the\s+role|your\s+role)\s*[:.]?\s*$/i;

  // Selectors that commonly host a section heading. We include semantic
  // headings (h1-h6, dt) and the ad-hoc div/span "headings" that ATS
  // templates ship — they're nearly always short, bold, and standalone.
  const HEADING_SELECTOR =
    "h1,h2,h3,h4,h5,h6,dt,strong,b,div[class*='heading' i],div[class*='title' i],span[class*='heading' i],span[class*='title' i]";

  /** Find Requirements / Description / Responsibilities sections in the DOM
   *  and return their concatenated text. Walks each matching heading's
   *  following siblings until the next heading-like element, gathering up
   *  to ~4KB per section. Returns null when no recognizable section was
   *  found, so the caller can fall back to the full page text. */
  function extractRequirementsText(): string | null {
    const root =
      document.querySelector("main") ??
      document.querySelector("[role='main']") ??
      document.querySelector("article") ??
      document.body;
    if (!root) return null;

    const headings = Array.from(root.querySelectorAll(HEADING_SELECTOR));
    const sections: string[] = [];
    const seen = new WeakSet<Element>();

    for (const h of headings) {
      const headingText = (h.textContent || "").replace(/\s+/g, " ").trim();
      // Skip empty, oversized (likely a paragraph, not a heading), or
      // already-collected nodes.
      if (!headingText || headingText.length > 80) continue;
      if (!REQUIREMENTS_HEADING_RE.test(headingText)) continue;
      if (seen.has(h)) continue;
      seen.add(h);

      const parts: string[] = [];
      let collected = 0;

      // Walk siblings of the heading. If the heading is a strong/b/span
      // wrapped inside a paragraph, we walk siblings of the wrapping
      // block-level ancestor instead so we collect the actual content
      // that follows the visual heading.
      const walkRoot =
        h.tagName === "STRONG" || h.tagName === "B" || h.tagName === "SPAN"
          ? (h.closest("p,div,li,header") ?? h)
          : h;

      // Same-block trailing text. For `<p><strong>Requirements:</strong>
      // 5+ years JS</p>`, walkRoot is the <p> and its content includes
      // the inline heading + the actual requirement; without this we'd
      // skip straight to the next <p> and miss the requirement entirely.
      // We strip the heading prefix and any leading separator (`: . - –
      // —`) so the remainder is the body of the section, not a duplicate
      // of the heading word.
      if (walkRoot !== h) {
        const blockText = (walkRoot.textContent || "")
          .replace(/\s+/g, " ")
          .trim();
        const remainder = blockText.startsWith(headingText)
          ? blockText
              .slice(headingText.length)
              .replace(/^[\s:.\-–—]+/, "")
              .trim()
          : blockText;
        if (remainder && remainder.length > 0 && remainder !== headingText) {
          parts.push(remainder);
          collected += remainder.length;
        }
      }

      let n: Element | null = walkRoot.nextElementSibling;
      while (n && collected < 4000) {
        // Stop when we hit the next heading-class element so we don't
        // bleed across sections.
        if (
          /^H[1-6]$/.test(n.tagName) ||
          (n.matches(HEADING_SELECTOR) &&
            REQUIREMENTS_HEADING_RE.test(
              (n.textContent || "").replace(/\s+/g, " ").trim(),
            ))
        ) {
          break;
        }
        const t = (n.textContent || "").replace(/\s+/g, " ").trim();
        if (t) {
          parts.push(t);
          collected += t.length;
        }
        n = n.nextElementSibling;
      }

      if (parts.length > 0) {
        sections.push(`${headingText}\n${parts.join("\n")}`);
      }
    }

    if (sections.length === 0) return null;
    return sections.join("\n\n").slice(0, 8_000);
  }

  function scrapePage(): ScrapedPage {
    const text = getMainText();
    const truncated = text.slice(0, 20_000);
    const category = detectCategory(truncated);
    const vaultSkillsHint =
      vault?.jobs && typeof vault.jobs.skills === "string"
        ? vault.jobs.skills
        : undefined;

    // Targeted Requirements/Description scrape. When found, it's the
    // preferred source for skill matching — keywords that appear in the
    // actual requirements list reflect what the listing wants, while
    // skills mentioned in unrelated nav/footer/related-jobs blocks are
    // noise. We fall back to the full main text when no recognizable
    // section was identifiable (older templates, custom layouts).
    const requirementsText = extractRequirementsText();
    const skillSource =
      requirementsText && requirementsText.length > 100
        ? requirementsText
        : truncated;

    const scraped: ScrapedPage = {
      category,
      url: location.href,
      title: document.title,
      textSample: truncated.slice(0, 600),
      requirementsText: requirementsText ?? undefined,
    };

    if (category === "jobs") {
      scraped.salary = extractSalary(truncated);
      scraped.yearsRequired = extractYearsRequired(skillSource);
      scraped.skills = extractSkills(skillSource, vaultSkillsHint);
      scraped.requiresUSAuth = extractRequiresUSAuth(truncated);
      scraped.noVisaSponsorship = extractNoVisaSponsorship(truncated);
      scraped.remote = extractRemote(truncated);
    } else if (category === "rentals") {
      scraped.rent = extractRent(truncated);
      scraped.incomeMultiple = extractIncomeMultiple(truncated);
      scraped.minCreditScore = extractMinCredit(truncated);
      scraped.petsAllowed = extractPetsAllowed(truncated);
    } else if (category === "startups") {
      scraped.vcStages = extractVcStages(truncated);
      scraped.vcCheckSize = extractVcCheckSize(truncated);
    } else {
      // Try to extract anything useful even when category is unknown
      scraped.salary = extractSalary(truncated);
      scraped.skills = extractSkills(skillSource, vaultSkillsHint);
    }

    return scraped;
  }

  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      const type = (message as { type?: string } | null)?.type;
      // Hard gate: a blacklisted host (or one whose privacy state
      // hasn't loaded yet) refuses every message — popup actions like
      // "analyze this page" or shortcut-triggered autofill must not
      // operate on opted-out sites.
      if (!privacyLoaded || extensionDisabled) {
        sendResponse({ ok: false, error: "disabled-by-privacy" });
        return false;
      }
      if (type === "ANALYZE_PAGE") {
        try {
          const scraped = scrapePage();
          sendResponse({ ok: true, scraped });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return false;
      }
      // Keyboard-shortcut trigger from the background service worker.
      // The background broadcasts twice: once to frameId 0 with
      // persistConsent=true (the user's intended origin), and once to all
      // frames with persistConsent=false (so iframe-hosted forms still get
      // filled but a 3rd-party iframe can't silently opt its own origin in
      // for the rest of the session). Top-frame is also accepted as a
      // belt-and-braces guard if the message ever loses its flag.
      if (type === "TRIGGER_AUTOFILL") {
        try {
          scanPage();
          const persist =
            (message as { persistConsent?: boolean }).persistConsent === true &&
            window.top === window;
          // The simulator types asynchronously, so the integer we get
          // back is the count ENQUEUED, not the count actually filled
          // when this response goes out. We surface both names so the
          // popup/UI can pick whichever it cares about — `filled` stays
          // for backward compatibility, `enqueued` reflects the truth.
          if (persist) {
            setAutoFillFlag(true);
            const enqueued = autoFillAllMatched();
            // Run the empty-required-field validator AFTER the typing
            // simulator has had time to settle. We only schedule it on
            // the top frame to avoid stacking N toasts on Workday-style
            // pages whose form lives in an iframe AND the parent doc.
            if (window.top === window) scheduleRequiredFieldValidation();
            sendResponse({ ok: true, filled: enqueued, enqueued, persisted: true });
          } else {
            // Fill once for this frame without persisting consent.
            const wasEnabled = autoFillEnabled;
            autoFillEnabled = true;
            let enqueued = 0;
            try {
              enqueued = autoFillAllMatched();
            } finally {
              autoFillEnabled = wasEnabled;
            }
            if (window.top === window) scheduleRequiredFieldValidation();
            sendResponse({ ok: true, filled: enqueued, enqueued, persisted: false });
          }
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return false;
      }
      return false;
    });
  }

  // -------------------------------------------------------------------------
  // Application submission tracker — when the user submits an application
  // form on a target domain, record an "Applied" row in the Kanban board.
  // -------------------------------------------------------------------------

  type ApplicationDomain = "Job" | "Rental" | "Startup" | "Freelance";

  function categoryToDomain(c: PageCategory): ApplicationDomain | null {
    if (c === "jobs") return "Job";
    if (c === "rentals") return "Rental";
    if (c === "startups") return "Startup";
    return null;
  }

  function getMetaContent(name: string): string | null {
    const sels = [
      `meta[property="${name}"]`,
      `meta[name="${name}"]`,
    ];
    for (const sel of sels) {
      const el = document.querySelector(sel) as HTMLMetaElement | null;
      const v = el?.content?.trim();
      if (v) return v;
    }
    return null;
  }

  function extractCompanyOrPropertyName(domain: ApplicationDomain): string {
    const ogSiteName = getMetaContent("og:site_name");
    const ogTitle = getMetaContent("og:title");
    const rawTitle = (document.title || "").trim();

    // For rentals, the listing title (often an address) is the most useful
    // "name". For jobs/startups, prefer og:site_name (the company brand).
    if (domain === "Rental") {
      const candidate = ogTitle || rawTitle || ogSiteName || location.hostname;
      return candidate.split(/\s[-–|·]\s/)[0].trim().slice(0, 200);
    }

    // Job-style titles often look like "Software Engineer at Acme - LinkedIn"
    // or "Acme - Software Engineer | Greenhouse".
    const atMatch = /\s+at\s+([^|·\-–—]+)/i.exec(rawTitle);
    if (domain === "Job" && atMatch) {
      return atMatch[1].trim().slice(0, 200);
    }

    if (ogSiteName) return ogSiteName.slice(0, 200);

    // Fall back to the first non-trivial segment of the title.
    const segments = rawTitle.split(/\s[-–|·]\s/).map((s) => s.trim()).filter(Boolean);
    if (segments.length > 0) return segments[0].slice(0, 200);

    return location.hostname;
  }

  // Strong patterns are unambiguous and fire on their own.
  const STRONG_SUBMIT_PATTERNS =
    /\b(submit\s+application|apply\s+now|send\s+application|review\s+and\s+submit|complete\s+application|finish\s+application|submit\s+my\s+application)\b/i;
  // Weak patterns are common single words that need an additional signal
  // (button[type=submit] or being inside a <form>) before we trust them.
  const WEAK_SUBMIT_PATTERNS = /^(submit|apply|send)$/i;

  function buttonText(el: Element): string {
    const text = (el.textContent || "").trim();
    const ariaLabel = el.getAttribute("aria-label") || "";
    const value = (el as HTMLInputElement).value || "";
    return `${text} ${ariaLabel} ${value}`.trim();
  }

  function isFormSubmitControl(el: Element): boolean {
    if (!(el instanceof HTMLElement)) return false;
    if (el instanceof HTMLInputElement && el.type === "submit") return true;
    if (el instanceof HTMLButtonElement) {
      // type defaults to "submit" inside a form
      if (el.type === "submit") return true;
    }
    return false;
  }

  function looksLikeSubmitButton(el: Element): boolean {
    const haystack = buttonText(el);
    if (!haystack) return false;
    if (STRONG_SUBMIT_PATTERNS.test(haystack)) return true;
    // Weak phrases (just "Submit", "Apply", "Send") only count when the
    // button is a real form-submit control or sits inside a <form>.
    if (WEAK_SUBMIT_PATTERNS.test(haystack.trim())) {
      if (isFormSubmitControl(el)) return true;
      if (el.closest("form")) return true;
    }
    return false;
  }

  function dedupeKey(): string {
    return `uv:applied:${location.origin}${location.pathname}`;
  }

  function alreadyRecordedThisPage(): boolean {
    try {
      return sessionStorage.getItem(dedupeKey()) !== null;
    } catch {
      return false;
    }
  }

  function markRecordedThisPage(): void {
    try {
      sessionStorage.setItem(dedupeKey(), String(Date.now()));
    } catch {
      // ignore
    }
  }

  let submissionInFlight = false;

  // -------------------------------------------------------------
  // Dealbreakers — global user prefs (min salary, remote-only,
  // sponsorship-required) evaluated against the current job page.
  // When violated we (1) inject a top-of-page red banner and
  // (2) hard-block the autofill button. Both are scoped to job
  // pages and wrapped in the same privacy gate as everything else.
  // -------------------------------------------------------------
  let dealbreakerPrefs: Dealbreakers = DEFAULT_DEALBREAKERS;
  let dealbreakerBlocked = false;
  let dealbreakerBannerHost: HTMLDivElement | null = null;

  function teardownDealbreakerBanner(): void {
    if (!dealbreakerBannerHost) return;
    try {
      dealbreakerBannerHost.remove();
    } catch {
      // ignore
    }
    dealbreakerBannerHost = null;
  }

  function showDealbreakerBanner(reason: string): void {
    teardownDealbreakerBanner();
    try {
      const host = document.createElement("div");
      host.style.cssText =
        "all: initial; position: fixed; top: 0; left: 0; right: 0; z-index: 2147483646;";
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = `
        <style>
          @keyframes uv-banner-in { from { transform: translateY(-100%); opacity: 0 } to { transform: none; opacity: 1 } }
          .b {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: linear-gradient(180deg, hsl(0 75% 45%) 0%, hsl(0 75% 38%) 100%);
            color: #fff;
            padding: 10px 16px;
            display: flex; align-items: center; gap: 12px;
            box-shadow: 0 6px 24px -8px rgba(220,38,38,.55), 0 0 0 1px rgba(0,0,0,.2);
            border-bottom: 1px solid rgba(0,0,0,.25);
            animation: uv-banner-in 240ms cubic-bezier(.16,1,.3,1);
            font-size: 13px; line-height: 1.4;
          }
          .icon { width: 22px; height: 22px; flex-shrink: 0; display: inline-flex;
                  align-items: center; justify-content: center; border-radius: 50%;
                  background: rgba(255,255,255,.18); }
          .body { flex: 1; min-width: 0; }
          .title { font-weight: 700; letter-spacing: .01em; }
          .desc { opacity: .92; font-size: 12px; margin-top: 1px;
                  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .close {
            all: unset; cursor: pointer;
            width: 24px; height: 24px; border-radius: 6px; flex-shrink: 0;
            display: inline-flex; align-items: center; justify-content: center;
            color: rgba(255,255,255,.85);
          }
          .close:hover { background: rgba(0,0,0,.18); color: #fff; }
        </style>
        <div class="b" role="alert" aria-live="assertive">
          <span class="icon">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          </span>
          <div class="body">
            <div class="title">This job does not meet your dealbreakers</div>
            <div class="desc"></div>
          </div>
          <button class="close" type="button" aria-label="Dismiss">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
          </button>
        </div>
      `;
      // Set reason via textContent (no HTML injection from page text).
      const desc = root.querySelector(".desc");
      if (desc) desc.textContent = reason;
      const target = document.documentElement || document.body;
      if (!target) return;
      target.appendChild(host);
      dealbreakerBannerHost = host;
      root
        .querySelector(".close")
        ?.addEventListener("click", () => teardownDealbreakerBanner());
    } catch (err) {
      console.warn("[Universal Vault] dealbreaker banner failed:", err);
    }
  }

  // -------------------------------------------------------------
  // Progress HUD — branded, fixed-top pill that mirrors the host
  // ATS's progress indicator. Detection is in @/lib/progress-detection
  // so the parsing logic stays unit-testable; this section only
  // owns rendering, lifecycle, and DOM observation.
  // -------------------------------------------------------------
  let progressHudHost: HTMLDivElement | null = null;
  // Closed shadow root reference — `progressHudHost.shadowRoot` is
  // null for closed roots, so we must keep our own handle to update
  // the contents on every step transition.
  let progressHudShadow: ShadowRoot | null = null;
  let lastProgress: ProgressInfo | null = null;
  let progressObserver: MutationObserver | null = null;
  let progressEvalScheduled = false;

  function teardownProgressHud(): void {
    if (progressHudHost) {
      try {
        progressHudHost.remove();
      } catch {
        // ignore — host node may already be detached
      }
      progressHudHost = null;
    }
    progressHudShadow = null;
    lastProgress = null;
  }

  /** Tear down the body-scope MutationObserver. Called from the
   *  privacy-disable path so a blacklisted host stops paying the
   *  per-mutation rAF + scrapePage cost. */
  function disconnectProgressObserver(): void {
    if (!progressObserver) return;
    try {
      progressObserver.disconnect();
    } catch {
      // ignore
    }
    progressObserver = null;
  }

  /** Build the HUD shadow root once. Subsequent calls only update
   *  the live values inside the existing root — we don't want a
   *  fresh "fade in" animation every time a step transitions. */
  function renderProgressHud(progress: ProgressInfo): void {
    if (!progressHudHost || !progressHudShadow) {
      try {
        const host = document.createElement("div");
        // 32px top offset leaves room for any host-page sticky chrome
        // and avoids overlapping the dealbreaker banner (which sits
        // at top:0 with its own slide-in animation when present).
        host.style.cssText =
          "all: initial; position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483645;";
        const root = host.attachShadow({ mode: "closed" });
        root.innerHTML = `
          <style>
            @keyframes uv-hud-in {
              from { opacity: 0; transform: translateY(-6px) scale(.98); }
              to   { opacity: 1; transform: none; }
            }
            .h {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
              min-width: 280px; max-width: 420px;
              padding: 8px 14px 10px;
              border-radius: 12px;
              background: linear-gradient(180deg, hsl(222 47% 9% / .96) 0%, hsl(222 47% 11% / .96) 100%);
              border: 1px solid hsl(217 33% 20%);
              backdrop-filter: blur(8px);
              -webkit-backdrop-filter: blur(8px);
              color: hsl(210 30% 96%);
              box-shadow: 0 12px 40px -12px rgba(0,0,0,.7),
                          0 0 0 1px hsl(198 100% 55% / .12),
                          0 8px 24px -10px hsl(198 100% 55% / .35);
              animation: uv-hud-in 220ms cubic-bezier(.16,1,.3,1);
              user-select: none;
            }
            .row { display: flex; align-items: center; gap: 10px;
                   font-size: 12px; line-height: 1.3; }
            .brand {
              flex-shrink: 0; width: 6px; height: 6px; border-radius: 50%;
              background: hsl(160 84% 55%); box-shadow: 0 0 6px hsl(160 84% 55% / .8);
            }
            .step {
              font-weight: 600; letter-spacing: .01em;
              color: hsl(210 30% 96%);
              white-space: nowrap;
            }
            .label {
              flex: 1; min-width: 0;
              color: hsl(215 20% 70%);
              white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            .pct { color: hsl(160 70% 70%); font-variant-numeric: tabular-nums;
                   font-weight: 600; flex-shrink: 0; }
            .bar {
              margin-top: 7px;
              height: 4px; border-radius: 999px;
              background: hsl(217 33% 17%);
              overflow: hidden; position: relative;
            }
            .fill {
              height: 100%;
              background: linear-gradient(90deg, hsl(198 100% 55%) 0%, hsl(160 84% 55%) 100%);
              border-radius: 999px;
              box-shadow: 0 0 8px hsl(198 100% 55% / .55);
              transition: width 320ms cubic-bezier(.16,1,.3,1);
            }
          </style>
          <div class="h" role="status" aria-live="polite">
            <div class="row">
              <span class="brand" aria-hidden="true"></span>
              <span class="step"></span>
              <span class="label"></span>
              <span class="pct"></span>
            </div>
            <div class="bar" aria-hidden="true"><div class="fill"></div></div>
          </div>
        `;
        const target = document.documentElement || document.body;
        if (!target) return;
        target.appendChild(host);
        progressHudHost = host;
        progressHudShadow = root;
      } catch (err) {
        console.warn("[Universal Vault] progress HUD failed to mount:", err);
        return;
      }
    }
    // Update text + bar via the closed-shadow-root reference we
    // captured at mount time — `host.shadowRoot` is null for closed
    // roots, so we MUST go through our own handle. Using textContent
    // prevents any HTML smuggled in via the host page's step labels
    // (e.g. a malicious careers site) from executing inside our
    // shadow tree.
    const root = progressHudShadow;
    if (!root) return;
    const stepEl = root.querySelector(".step") as HTMLElement | null;
    const labelEl = root.querySelector(".label") as HTMLElement | null;
    const pctEl = root.querySelector(".pct") as HTMLElement | null;
    const fillEl = root.querySelector(".fill") as HTMLElement | null;
    if (stepEl) {
      stepEl.textContent = `Step ${progress.currentStep} of ${progress.totalSteps}`;
    }
    if (labelEl) {
      labelEl.textContent = progress.label ? `· ${progress.label}` : "";
    }
    const pct = Math.round((progress.currentStep / progress.totalSteps) * 100);
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (fillEl) fillEl.style.width = `${pct}%`;
    progressHudHost.setAttribute(
      "aria-label",
      `Application progress: step ${progress.currentStep} of ${progress.totalSteps}`,
    );
  }

  /** Idempotent — safe to call from init, watchPrivacy re-scan,
   *  watchNavigation (SPA route change), and the MutationObserver
   *  in watchProgressMutations. Caller is NOT responsible for the
   *  privacy gate; this function checks it. */
  function evaluateProgress(): void {
    if (!privacyLoaded || extensionDisabled) {
      teardownProgressHud();
      disconnectProgressObserver();
      return;
    }
    // Don't show progress on top of the dealbreaker banner — the
    // form is hard-blocked anyway, so step progress is meaningless.
    if (dealbreakerBlocked) {
      teardownProgressHud();
      return;
    }
    let category: PageCategory | null = null;
    try {
      category = scrapePage().category;
    } catch {
      // Fall through — non-fatal; we just won't show the HUD.
    }
    // Limit to job pages: rentals/startups apply flows rarely have
    // multi-step progress, and showing the HUD on a generic page
    // would be visual noise.
    if (category !== "jobs") {
      teardownProgressHud();
      return;
    }
    let progress: ProgressInfo | null = null;
    try {
      progress = detectProgress(document);
    } catch {
      progress = null;
    }
    if (!progress) {
      teardownProgressHud();
      return;
    }
    // Sanity guard — detectors all clamp, but a hostile DOM that
    // smuggles past every check shouldn't crash our render path.
    if (
      progress.currentStep < 1 ||
      progress.totalSteps < 2 ||
      progress.currentStep > progress.totalSteps
    ) {
      teardownProgressHud();
      return;
    }
    if (progressEqual(progress, lastProgress)) return;
    lastProgress = progress;
    renderProgressHud(progress);
  }

  /** Schedule a single coalesced evaluateProgress() on the next
   *  animation frame. The host page's progress indicator may flip
   *  many DOM nodes inside one transition (Workday animates pills
   *  + heading text), and we don't want to recompute for each. */
  function scheduleProgressEval(): void {
    if (progressEvalScheduled) return;
    progressEvalScheduled = true;
    requestAnimationFrame(() => {
      progressEvalScheduled = false;
      evaluateProgress();
    });
  }

  /** Wire a body-scoped MutationObserver so step transitions that
   *  don't trigger a navigation (Workday's in-place pill swap, the
   *  text-scan fallback's heading rewrite) still update the HUD. */
  function watchProgressMutations(): void {
    if (progressObserver) return;
    try {
      progressObserver = new MutationObserver(() => scheduleProgressEval());
      progressObserver.observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "aria-current",
          "aria-valuenow",
          "aria-valuemax",
          "class",
          "data-automation-id",
        ],
      });
    } catch {
      // MutationObserver unavailable (very rare) — HUD will still
      // update on watchNavigation events; we just lose in-place
      // step transitions for hosts that don't navigate.
      progressObserver = null;
    }
  }

  /** Re-scrapes the current page and updates `dealbreakerBlocked` +
   *  the on-page banner. Idempotent and safe to call from init,
   *  watchPrivacy re-scan, watchDealbreakers (prefs changed), and
   *  watchNavigation (SPA route change). Caller must privacy-gate. */
  function evaluateDealbreakers(): void {
    if (extensionDisabled) {
      dealbreakerBlocked = false;
      teardownDealbreakerBanner();
      return;
    }
    let scraped: ScrapedPage;
    try {
      scraped = scrapePage();
    } catch {
      return;
    }
    if (scraped.category !== "jobs") {
      // Banner / block only apply to job pages — clear any stale state
      // from a prior SPA route that *was* a job page.
      dealbreakerBlocked = false;
      teardownDealbreakerBanner();
      return;
    }
    const violations = evaluateDealbreakersPure(
      {
        salaryMax: scraped.salary?.max,
        remote: scraped.remote,
        // Either explicit "no sponsorship" or "must already be authorized"
        // counts as a sponsorship dealbreaker — both mean the user can't
        // get sponsored here.
        noSponsorship:
          scraped.noVisaSponsorship === true || scraped.requiresUSAuth === true,
      },
      dealbreakerPrefs,
    );
    if (violations.length === 0) {
      dealbreakerBlocked = false;
      teardownDealbreakerBanner();
      // Re-show autofill UI on any currently-focused field.
      if (containerEl) containerEl.removeAttribute("data-blocked");
      return;
    }
    dealbreakerBlocked = true;
    // Hide any currently-visible autofill bubble immediately.
    if (containerEl) {
      containerEl.removeAttribute("data-visible");
      containerEl.dataset.blocked = "true";
    }
    if (aiContainerEl) aiContainerEl.removeAttribute("data-visible");
    showDealbreakerBanner(describeViolations(violations, dealbreakerPrefs));
  }

  function watchDealbreakerPrefs(): void {
    watchDealbreakers((next) => {
      dealbreakerPrefs = next;
      // Privacy gate is checked inside evaluateDealbreakers().
      evaluateDealbreakers();
    });
  }

  /**
   * One-shot, closed-shadow-DOM toast for "Application tracked".
   * Mirrors the outreach panel's isolation strategy: the host node
   * is appended directly to <html>, the styles live inside a closed
   * shadow root, and the whole thing tears itself down on dismiss
   * or auto-timeout. Caller is responsible for the privacy gate.
   */
  function showApplicationTrackedToast(companyName: string): void {
    try {
      const host = document.createElement("div");
      // Defensive: page CSS resets shouldn't reach into a closed
      // shadow root, but explicit isolation here is cheap insurance.
      host.style.cssText =
        "all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483646;";
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = `
        <style>
          @keyframes uv-in { from { opacity: 0; transform: translateY(8px) scale(.98) } to { opacity: 1; transform: none } }
          @keyframes uv-out { to { opacity: 0; transform: translateY(8px) scale(.98) } }
          .t {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            min-width: 240px; max-width: 360px;
            padding: 10px 12px;
            border-radius: 10px;
            background: linear-gradient(180deg, hsl(222 47% 8%) 0%, hsl(222 47% 10%) 100%);
            border: 1px solid hsl(217 33% 17%);
            color: hsl(210 30% 96%);
            font-size: 13px; line-height: 1.4;
            box-shadow: 0 10px 30px -8px rgba(0,0,0,.6),
                        0 0 0 1px hsl(198 100% 55% / .15),
                        0 12px 28px -10px hsl(198 100% 55% / .45);
            display: flex; align-items: flex-start; gap: 10px;
            animation: uv-in 220ms cubic-bezier(.16,1,.3,1);
          }
          .t.leave { animation: uv-out 180ms ease forwards; }
          .icon {
            width: 18px; height: 18px; flex-shrink: 0;
            display: inline-flex; align-items: center; justify-content: center;
            border-radius: 6px; margin-top: 1px;
            background: hsl(160 84% 45% / .18);
            color: hsl(160 84% 65%);
          }
          .body { flex: 1; min-width: 0; }
          .title { font-weight: 600; }
          .desc { margin-top: 2px; color: hsl(215 20% 70%); font-size: 12px;
                  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .close {
            all: unset; cursor: pointer; color: hsl(215 20% 70%);
            width: 20px; height: 20px; border-radius: 6px; flex-shrink: 0;
            display: inline-flex; align-items: center; justify-content: center;
          }
          .close:hover { background: hsl(217 33% 17%); color: hsl(210 30% 96%); }
        </style>
        <div class="t" role="status" aria-live="polite">
          <span class="icon">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </span>
          <div class="body">
            <div class="title">Application tracked</div>
            <div class="desc"></div>
          </div>
          <button class="close" type="button" aria-label="Dismiss">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
          </button>
        </div>
      `;
      // Set the company name via textContent to avoid HTML injection
      // — a malicious listing page could pick a hostile company name.
      const desc = root.querySelector(".desc");
      if (desc) desc.textContent = `Saved to your tracker · ${companyName}`;

      const target = document.documentElement || document.body;
      if (!target) return;
      target.appendChild(host);

      let dismissed = false;
      const dismiss = (): void => {
        if (dismissed) return;
        dismissed = true;
        const t = root.querySelector(".t");
        t?.classList.add("leave");
        setTimeout(() => host.remove(), 220);
      };
      root.querySelector(".close")?.addEventListener("click", dismiss);
      setTimeout(dismiss, 3500);
    } catch (err) {
      // Toast is purely cosmetic — never block the success path.
      console.warn("[Universal Vault] toast injection failed:", err);
    }
  }

  // -------------------------------------------------------------
  // Post-submission confirmation tracking — when the user lands on
  // a "Thank You" / "Application Received" page after submitting,
  // scrape the Application ID / Confirmation Number and PATCH it
  // into the row we already inserted. The pending application id
  // lives in sessionStorage keyed to the origin so a multi-step
  // Workday redirect (submit -> intermediate -> success) preserves
  // the correlation across full navigations.
  // -------------------------------------------------------------

  function persistPendingConfirmation(applicationId: string): void {
    try {
      const value: PendingConfirmation = {
        applicationId,
        recordedAt: Date.now(),
        host: location.host,
      };
      sessionStorage.setItem(pendingKey(location.origin), JSON.stringify(value));
    } catch {
      // sessionStorage can throw on opaque-origin iframes or in
      // privacy modes — non-fatal; we just lose the correlation.
    }
  }

  function readPendingConfirmation(): PendingConfirmation | null {
    try {
      const raw = sessionStorage.getItem(pendingKey(location.origin));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as PendingConfirmation;
      if (
        !parsed ||
        typeof parsed.applicationId !== "string" ||
        typeof parsed.recordedAt !== "number"
      ) {
        return null;
      }
      // Expire stale entries — a user who closes the success tab
      // and comes back hours later should NOT have us patch the
      // row with whatever happens to be on a later page.
      if (Date.now() - parsed.recordedAt > PENDING_TTL_MS) {
        sessionStorage.removeItem(pendingKey(location.origin));
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function clearPendingConfirmation(): void {
    try {
      sessionStorage.removeItem(pendingKey(location.origin));
    } catch {
      // ignore
    }
  }

  function isAlreadyConfirmed(applicationId: string): boolean {
    try {
      return sessionStorage.getItem(confirmedKey(applicationId)) !== null;
    } catch {
      return false;
    }
  }

  let confirmationInFlight = false;

  function markConfirmed(applicationId: string): void {
    try {
      sessionStorage.setItem(confirmedKey(applicationId), String(Date.now()));
    } catch {
      // ignore
    }
  }

  /** Idempotent — safe to call from init, watchNavigation, and the
   *  immediate post-submit timer. Privacy-gated. No-op when there's
   *  no pending application id for this origin. */
  function scanForPostSubmission(): void {
    if (!privacyLoaded || extensionDisabled) return;
    const pending = readPendingConfirmation();
    if (!pending) return;
    if (isAlreadyConfirmed(pending.applicationId)) return;
    // Use a bounded body sample — DOM may be huge on SPA shells.
    const bodyText =
      (document.body?.innerText || document.body?.textContent || "").slice(
        0,
        20_000,
      );
    const signal = detectSuccessState(location.href, bodyText);
    if (!signal.isSuccess) return;
    const confirmation = extractConfirmationNumber(bodyText);
    // In-flight latch — prevents a flurry of SPA DOM mutations on
    // the success page (analytics, hydration) from firing N parallel
    // background round-trips. We only persist the "confirmed"
    // marker AFTER the background acks success, so a transient
    // failure (service worker wake, network blip) leaves the
    // pending entry intact and the next nav / scan can retry.
    if (confirmationInFlight) return;
    confirmationInFlight = true;
    if (!chrome?.runtime?.sendMessage) {
      confirmationInFlight = false;
      return;
    }
    try {
      chrome.runtime.sendMessage(
        {
          type: "RECORD_APPLICATION_CONFIRMATION",
          applicationId: pending.applicationId,
          confirmationNumber: confirmation ?? null,
          successUrl: location.href,
        },
        (response: { ok?: boolean; error?: string; skipped?: string } | undefined) => {
          confirmationInFlight = false;
          const lastError = chrome.runtime.lastError;
          if (lastError || !response?.ok) {
            // Permanent skips (no row, missing config, bad payload)
            // shouldn't be retried — clear pending so we don't keep
            // re-scanning every SPA mutation forever.
            const skip = response?.skipped;
            if (
              skip === "no-row" ||
              skip === "no-supabase-config" ||
              skip === "invalid-payload"
            ) {
              markConfirmed(pending.applicationId);
              clearPendingConfirmation();
            }
            // Otherwise: leave pending in place so the next SPA nav
            // / page-load retries. PENDING_TTL_MS bounds the retry
            // window naturally.
            console.warn(
              "[Universal Vault] confirmation patch failed:",
              lastError?.message || response?.error,
            );
            return;
          }
          // Success — persist the dedupe marker and drop the pending
          // entry so subsequent navigations on this origin don't
          // re-fire (e.g. the user clicks back to the listing).
          markConfirmed(pending.applicationId);
          clearPendingConfirmation();
          // Re-check privacy after the async round-trip — same
          // reasoning as the RECORD_APPLICATION success path.
          if (extensionDisabled) return;
          if (confirmation) {
            showApplicationTrackedToast(`Confirmation: ${confirmation}`);
          }
        },
      );
    } catch (err) {
      confirmationInFlight = false;
      console.warn("[Universal Vault] confirmation sendMessage failed:", err);
    }
  }

  function handleSubmissionDetected(): void {
    if (submissionInFlight) return;
    // Telemetry — including company-name extraction and sending to the
    // tracker — must not run on blacklisted hosts. Also gate on
    // privacyLoaded so a submit that fires before init resolves is
    // ignored rather than recorded against a maybe-blacklisted origin.
    if (!privacyLoaded || extensionDisabled) return;
    if (alreadyRecordedThisPage()) return;
    if (!chrome?.runtime?.sendMessage) return;

    const scraped = (() => {
      try {
        return scrapePage();
      } catch {
        return null;
      }
    })();
    if (!scraped) return;
    const domain = categoryToDomain(scraped.category);
    if (!domain) return; // not a target domain

    const companyName = extractCompanyOrPropertyName(domain);
    if (!companyName) return;

    submissionInFlight = true;
    // Optimistically mark so rapid double-submits (e.g. retries) don't fan out.
    markRecordedThisPage();

    try {
      chrome.runtime.sendMessage(
        {
          type: "RECORD_APPLICATION",
          companyName,
          domain,
          url: location.href,
          pageTitle: document.title,
        },
        (response: { ok?: boolean; id?: string; error?: string; skipped?: string } | undefined) => {
          submissionInFlight = false;
          const lastError = chrome.runtime.lastError;
          if (lastError || !response?.ok) {
            // Roll back the dedup marker so the user can try again on retry.
            try {
              sessionStorage.removeItem(dedupeKey());
            } catch {
              // ignore
            }
            // Don't be noisy if Supabase isn't configured yet.
            if (response?.skipped !== "no-supabase-config") {
              console.warn(
                "[Universal Vault] Could not record application:",
                lastError?.message || response?.error,
              );
            }
            return;
          }
          // Success: surface a one-shot in-page toast so the user
          // gets feedback that we noticed the submission. Re-check
          // privacy first — `watchPrivacy` may have flipped the host
          // to disabled in the time it took the background to round
          // trip, and a toast injected after that would be a leak.
          if (extensionDisabled) return;
          showApplicationTrackedToast(companyName);
          // Persist the freshly-inserted application id so a
          // subsequent navigation to the ATS's "Thank You" page
          // (Workday/Lever/Greenhouse all redirect) can correlate
          // the scraped Confirmation Number back to this row.
          if (response?.id) {
            persistPendingConfirmation(response.id);
            // Run the post-submission scan immediately too — Lever
            // and a few SPAs swap the DOM in place WITHOUT a URL
            // change, so the post-submission detector needs a tick.
            setTimeout(() => scanForPostSubmission(), 800);
          }
        },
      );
    } catch (err) {
      submissionInFlight = false;
      console.warn("[Universal Vault] sendMessage failed:", err);
    }
  }

  function attachSubmissionListeners(): void {
    // 1. Native form submit (covers Enter key inside an <input> in a form
    // and clicks on buttons whose default type is "submit").
    document.addEventListener(
      "submit",
      (e) => {
        if (!e.isTrusted) return;
        // Defer slightly so the host site's submit handler runs first.
        setTimeout(handleSubmissionDetected, 250);
      },
      true,
    );

    // 2. Click on strong-pattern apply/submit buttons (covers SPAs like
    // Greenhouse/Lever that don't use a real <form>). Restricted to actual
    // buttons or input[type=submit]; weak phrases additionally require a
    // form-submit role to count (see looksLikeSubmitButton).
    document.addEventListener(
      "click",
      (e) => {
        if (!e.isTrusted) return;
        const target = e.target as Element | null;
        if (!target) return;
        const btn = target.closest(
          "button, input[type='submit'], input[type='button']",
        );
        if (!btn) return;
        if (!looksLikeSubmitButton(btn)) return;
        // Defer so client-side validation can fail before we record.
        setTimeout(handleSubmissionDetected, 400);
      },
      true,
    );
  }

  attachSubmissionListeners();
})();
