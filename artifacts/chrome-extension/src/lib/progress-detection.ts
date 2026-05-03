/**
 * Progress detection for multi-step ATS application flows.
 *
 * Workday, Greenhouse, Lever, iCIMS, SmartRecruiters all expose a
 * progress indicator in the host page DOM — most use either an
 * ARIA progressbar role, a "Step X of Y" label, or a list of step
 * items where the active one is class-tagged. We mirror whatever
 * we can scrape into our own branded HUD so the user can see their
 * position in the flow without parsing the host's chrome.
 *
 * Pure module: no DOM mutation, no chrome.* calls. The content
 * script is responsible for invoking these and rendering output.
 */

export interface ProgressInfo {
  /** 1-indexed current step. */
  currentStep: number;
  /** Total number of steps in the flow. */
  totalSteps: number;
  /** Optional human label for the current step (e.g. "Work Experience").
   *  May be undefined when the host page only exposes counts. */
  label?: string;
  /** Detector that produced this — used for debugging / telemetry. */
  source:
    | "aria-progressbar"
    | "workday"
    | "greenhouse"
    | "lever"
    | "step-list"
    | "text-scan";
}

/**
 * Return the strongest progress signal we can find on the page,
 * or null if no detector matched. Detectors are tried in order
 * of specificity so a Workday-shaped page never falls through to
 * the noisy text-scan fallback.
 */
export function detectProgress(root: Document | Element): ProgressInfo | null {
  return (
    detectAriaProgressbar(root) ??
    detectWorkday(root) ??
    detectGreenhouse(root) ??
    detectLever(root) ??
    detectStepList(root) ??
    detectFromText(root) ??
    null
  );
}

// ------------------ ARIA progressbar ------------------
// Many ATS shells (and accessible custom widgets) expose the
// progress as a single element with role=progressbar. The values
// are 0-indexed percentages OR raw step numbers, depending on the
// host. We treat aria-valuenow/aria-valuemax as raw step counts
// when valuemax is small (<= 20); otherwise we treat them as a
// percentage and fall through to other detectors.
function detectAriaProgressbar(root: Document | Element): ProgressInfo | null {
  const el = root.querySelector(
    '[role="progressbar"][aria-valuenow][aria-valuemax]',
  );
  if (!el) return null;
  const now = Number(el.getAttribute("aria-valuenow"));
  const max = Number(el.getAttribute("aria-valuemax"));
  if (!Number.isFinite(now) || !Number.isFinite(max)) return null;
  if (max < 2 || max > 20) return null;
  const current = clampStep(now, max);
  const label =
    el.getAttribute("aria-label")?.trim() ||
    el.getAttribute("aria-valuetext")?.trim() ||
    undefined;
  return {
    currentStep: current,
    totalSteps: max,
    label: cleanLabel(label),
    source: "aria-progressbar",
  };
}

// ------------------ Workday ------------------
// Workday's myWorkdayJobs shell uses data-automation-id selectors.
// `progressBar` wraps step pills; the active one carries
// `data-automation-id="progressBarActiveStep"`.
function detectWorkday(root: Document | Element): ProgressInfo | null {
  const bar = root.querySelector('[data-automation-id="progressBar"]');
  if (!bar) return null;
  const steps = Array.from(
    bar.querySelectorAll(
      '[data-automation-id^="progressBarStep"], [data-automation-id="progressBarActiveStep"]',
    ),
  );
  if (steps.length < 2) return null;
  const activeIdx = steps.findIndex(
    (s) => s.getAttribute("data-automation-id") === "progressBarActiveStep",
  );
  const current = activeIdx >= 0 ? activeIdx + 1 : 1;
  const label = activeIdx >= 0 ? cleanLabel(textOf(steps[activeIdx])) : undefined;
  return {
    currentStep: current,
    totalSteps: steps.length,
    label,
    source: "workday",
  };
}

// ------------------ Greenhouse ------------------
// Greenhouse's hosted boards expose either "step-{n} active" classes
// on a list, or a textual "Step N of M" at the top of the form.
function detectGreenhouse(root: Document | Element): ProgressInfo | null {
  // Class-based step list, scoped to the application form.
  const container = root.querySelector(
    "form#application_form, [data-source='greenhouse'], .application--form",
  );
  if (!container) return null;
  const items = Array.from(
    container.querySelectorAll('ol li, ul li, [role="listitem"]'),
  ).filter((li) => /step/i.test(li.className) || li.matches('[aria-current]'));
  if (items.length < 2) return null;
  const activeIdx = items.findIndex(
    (li) =>
      li.matches('[aria-current="step"]') ||
      /\bactive\b|\bcurrent\b/i.test(li.className),
  );
  if (activeIdx < 0) return null;
  return {
    currentStep: activeIdx + 1,
    totalSteps: items.length,
    label: cleanLabel(textOf(items[activeIdx])),
    source: "greenhouse",
  };
}

// ------------------ Lever ------------------
// Lever's `jobs.lever.co` apply form is single-page so it rarely
// has progress; their newer hosted multi-step flow uses a
// `.posting-progress` container with `.posting-progress-step` items.
function detectLever(root: Document | Element): ProgressInfo | null {
  const bar = root.querySelector(".posting-progress, [data-qa='progress-bar']");
  if (!bar) return null;
  const items = Array.from(
    bar.querySelectorAll(
      ".posting-progress-step, [data-qa^='progress-step']",
    ),
  );
  if (items.length < 2) return null;
  const activeIdx = items.findIndex((li) =>
    /\bactive\b|\bcurrent\b/i.test(li.className),
  );
  if (activeIdx < 0) return null;
  return {
    currentStep: activeIdx + 1,
    totalSteps: items.length,
    label: cleanLabel(textOf(items[activeIdx])),
    source: "lever",
  };
}

// ------------------ Generic step list ------------------
// Many bespoke ATS pages render an <ol>/<ul> of step pills with
// one carrying `aria-current="step"` (the recommended ARIA
// pattern). We prefer this over the text-scan because it gives
// us a step name and an exact total.
function detectStepList(root: Document | Element): ProgressInfo | null {
  const active = root.querySelector('[aria-current="step"]');
  if (!active) return null;
  // Walk up to the nearest list container so we can count siblings.
  const list = active.closest('ol, ul, [role="list"], nav');
  if (!list) return null;
  const items = Array.from(
    list.querySelectorAll(
      ':scope > li, :scope > [role="listitem"], :scope > a, :scope > div',
    ),
  );
  if (items.length < 2) return null;
  const activeIdx = items.indexOf(active as Element);
  if (activeIdx < 0) {
    // The active element might be a descendant of one of the items
    // rather than the item itself. Find the ancestor that IS one.
    const wrapper = items.find((it) => it.contains(active));
    if (!wrapper) return null;
    return {
      currentStep: items.indexOf(wrapper) + 1,
      totalSteps: items.length,
      label: cleanLabel(textOf(active)),
      source: "step-list",
    };
  }
  return {
    currentStep: activeIdx + 1,
    totalSteps: items.length,
    label: cleanLabel(textOf(active)),
    source: "step-list",
  };
}

// ------------------ Text-scan fallback ------------------
// "Step 2 of 5", "2 of 5", "Page 2 / 5". Only trusted when the
// match appears in a heading-like element to avoid grabbing some
// random "2 of 5 reviews" widget elsewhere on the page.
function detectFromText(root: Document | Element): ProgressInfo | null {
  const candidates = Array.from(
    root.querySelectorAll(
      "h1, h2, h3, h4, legend, [role='heading'], .step-indicator, .progress-text",
    ),
  );
  for (const el of candidates) {
    const txt = textOf(el);
    if (!txt) continue;
    // Require an explicit "step"/"page"/"section" prefix — bare
    // "2 of 5" matches plenty of unrelated content (review counts,
    // image carousels, listing previews). False positives in the
    // progress HUD are worse than missing one — the HUD just
    // wouldn't show; a wrong number actively misleads the user.
    const m =
      /\bstep\s+(\d{1,2})\s+(?:of|\/)\s+(\d{1,2})\b/i.exec(txt) ||
      /\bpage\s+(\d{1,2})\s+(?:of|\/)\s+(\d{1,2})\b/i.exec(txt) ||
      /\bsection\s+(\d{1,2})\s+(?:of|\/)\s+(\d{1,2})\b/i.exec(txt);
    if (!m) continue;
    const cur = Number(m[1]);
    const total = Number(m[2]);
    if (!Number.isFinite(cur) || !Number.isFinite(total)) continue;
    if (total < 2 || total > 20) continue;
    if (cur < 1 || cur > total) continue;
    // Pull a label from the heading text minus the matched prefix.
    const label = cleanLabel(
      txt.replace(
        /\b(?:step|page|section)\s+\d{1,2}\s+(?:of|\/)\s+\d{1,2}[\s:.\-—]*/i,
        "",
      ),
    );
    return { currentStep: cur, totalSteps: total, label, source: "text-scan" };
  }
  return null;
}

// ------------------ helpers ------------------

function clampStep(now: number, max: number): number {
  if (now < 1) return 1;
  if (now > max) return max;
  return Math.round(now);
}

function textOf(el: Element | null | undefined): string {
  if (!el) return "";
  // Prefer aria-label when set — better signal on icon-only step pills.
  const aria = el.getAttribute?.("aria-label");
  if (aria && aria.trim().length > 0) return aria.trim();
  const t = (el as HTMLElement).innerText || el.textContent || "";
  return t.replace(/\s+/g, " ").trim();
}

function cleanLabel(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (!trimmed) return undefined;
  // Cap so a hostile or chatty heading can't blow up our HUD layout.
  return trimmed.slice(0, 80);
}

/** Returns true when two progress reads are equivalent for rendering
 *  purposes — the HUD only needs to re-paint when something changed. */
export function progressEqual(
  a: ProgressInfo | null,
  b: ProgressInfo | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.currentStep === b.currentStep &&
    a.totalSteps === b.totalSteps &&
    a.label === b.label
  );
}
