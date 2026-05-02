(() => {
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

  let vault: VaultData | null = null;
  let activeInput: HTMLInputElement | HTMLTextAreaElement | null = null;
  let activeMatch: FieldPattern | null = null;
  let activeValue: string | null = null;
  let buttonEl: HTMLButtonElement | null = null;
  let labelEl: HTMLSpanElement | null = null;
  let containerEl: HTMLDivElement | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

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
        setNativeValue(activeInput, activeValue);
        flashSuccess();
      }
    });

    containerEl.addEventListener("mouseenter", cancelHide);
    containerEl.addEventListener("mouseleave", scheduleHide);

    document.documentElement.appendChild(containerEl);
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

  function setNativeValue(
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
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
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
    if (ariaLabelledBy) {
      ariaLabelledBy.split(/\s+/).forEach((id) => {
        const el = document.getElementById(id);
        if (el?.textContent) parts.push(el.textContent);
      });
    }
    if (input.placeholder) parts.push(input.placeholder);
    if (input.id) {
      try {
        const label = document.querySelector(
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

  function processInput(el: Element): void {
    if (!isFillableInput(el)) return;
    if (el.hasAttribute(PROCESSED_ATTR)) return;

    const match = matchInputToField(el);
    if (!match) return;

    const value = getValueForMatch(match);
    if (!value) {
      el.setAttribute(PROCESSED_ATTR, "no-value");
      return;
    }

    el.setAttribute(PROCESSED_ATTR, "matched");
    el.setAttribute("data-uv-category", match.category);
    el.setAttribute("data-uv-field", match.field);

    el.addEventListener("focus", () => showButton(el, match, value));
    el.addEventListener("mouseenter", () => showButton(el, match, value));
    el.addEventListener("blur", () => scheduleHide());
    el.addEventListener("mouseleave", () => scheduleHide());
  }

  function scanPage(): void {
    if (!vault) return;
    const inputs = document.querySelectorAll("input, textarea");
    inputs.forEach((el) => processInput(el));
  }

  function showButton(
    input: HTMLInputElement | HTMLTextAreaElement,
    match: FieldPattern,
    value: string,
  ): void {
    if (!containerEl || !labelEl) return;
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
    const rect = input.getBoundingClientRect();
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

  function resetProcessing(): void {
    document.querySelectorAll(`[${PROCESSED_ATTR}]`).forEach((el) => {
      el.removeAttribute(PROCESSED_ATTR);
      el.removeAttribute("data-uv-category");
      el.removeAttribute("data-uv-field");
    });
  }

  function watchStorage(): void {
    if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !(STORAGE_KEY in changes)) return;
      vault = (changes[STORAGE_KEY].newValue as VaultData) ?? null;
      resetProcessing();
      scanPage();
    });
  }

  function watchDom(): void {
    let scanScheduled = false;
    const scheduleScan = () => {
      if (scanScheduled) return;
      scanScheduled = true;
      const run = () => {
        scanScheduled = false;
        scanPage();
      };
      if (typeof requestIdleCallback === "function") {
        requestIdleCallback(run, { timeout: 300 });
      } else {
        setTimeout(run, 150);
      }
    };

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "childList" && m.addedNodes.length > 0) {
          for (const node of m.addedNodes) {
            if (
              node instanceof HTMLInputElement ||
              node instanceof HTMLTextAreaElement ||
              (node instanceof Element &&
                node.querySelector?.("input, textarea"))
            ) {
              scheduleScan();
              return;
            }
          }
          continue;
        }
        if (
          m.type === "attributes" &&
          (m.target instanceof HTMLInputElement ||
            m.target instanceof HTMLTextAreaElement)
        ) {
          scheduleScan();
          return;
        }
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["id", "name", "aria-label", "placeholder"],
    });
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

  async function init(): Promise<void> {
    await loadVault();
    injectStyles();
    buildButton();
    scanPage();
    watchDom();
    watchStorage();
    watchViewport();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
