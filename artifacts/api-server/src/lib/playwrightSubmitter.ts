// Playwright submit step.
//
// Given a page that has already been filled by playwrightFiller, this
// module locates a submit affordance, clicks it, and decides whether the
// submission actually went through. The previous version of this file
// also accepted `networkidle` as a confirmation signal — that turned out
// to be a false-positive trap because Playwright resolves
// `waitForLoadState('networkidle')` immediately when a page is already
// idle (very common for SPAs whose click handler runs synchronously and
// stays on the same URL). It also accepted any URL change, which would
// classify a redirect to a Cloudflare/captcha interstitial as success.
//
// The hardened design here only marks a run "submitted" when:
//
//   1. We observe a 2xx/3xx response for a POST/PUT/PATCH request that
//      fires *after* the click (`form-response`), or
//   2. The URL changes to a destination we then verify is NOT a captcha
//      or block page (`url-changed`), or
//   3. Text matching the success regex appears in the DOM and was NOT
//      already present pre-click (`success-text`).
//
// On top of those positive signals, a negative gate runs against the
// post-click page: if the URL or DOM looks like a challenge / blocked /
// access-denied state, we override any positive signal and force the
// run into the failure path.

import type { Page, Response as PWResponse } from "playwright";
import { logger } from "./logger";

export interface SubmitOptions {
  // Hard cap on the click itself (button might be offscreen or covered
  // by a toast/cookie banner; Playwright will retry by default).
  clickTimeoutMs?: number;
  // How long we wait for *any* of the three confirmation signals.
  confirmTimeoutMs?: number;
}

export interface SubmitResult {
  submitted: boolean;
  // Which signal fired (or "timeout" if none did, or "blocked" if a
  // positive signal was overridden by the negative gate).
  confirmation:
    | "form-response"
    | "url-changed"
    | "success-text"
    | "blocked"
    | "timeout";
  buttonKind: "explicit" | "text-match";
  buttonLabel: string;
  finalUrl: string;
  // Populated when the negative gate fires.
  blockedReason?: string;
}

const SUCCESS_TEXT_RE_SOURCE =
  "thank\\s*you|application\\s*(received|submitted|sent)|successfully\\s*submitted|submission\\s*(received|complete)|we'?ve?\\s*received\\s*your|your\\s*application\\s*has\\s*been|confirmation";

const BLOCKED_URL_RE =
  /\/(challenge|captcha|cdn-cgi\/|cf-chl|access[-_]?denied|blocked|forbidden|robot[-_]?check)\b/i;

const BLOCKED_BODY_RE_SOURCE =
  "captcha|verify\\s*you\\s*are\\s*human|are\\s*you\\s*a\\s*human|robot\\s*check|access\\s*denied|cloudflare\\s*ray|just\\s*a\\s*moment|please\\s*verify\\s*you\\s*are\\s*not\\s*a\\s*robot|attention\\s*required";

export async function submit(
  page: Page,
  options: SubmitOptions = {},
): Promise<SubmitResult> {
  const clickTimeout = options.clickTimeoutMs ?? 10_000;
  const confirmTimeout = options.confirmTimeoutMs ?? 20_000;

  // 1. Tag the submit target inside the page so we can address it via a
  //    stable selector regardless of DOM mutations after click.
  const tagged = (await page.evaluate(() => {
    const KEYWORDS =
      /(submit\s*(application|form)?|apply\s*now|^apply$|send\s*(application|message)?|finish|complete\s*application)/i;

    function tag(el: Element, kind: "explicit" | "text-match"): {
      found: true;
      kind: "explicit" | "text-match";
      label: string;
    } {
      el.setAttribute("data-uv-submit-target", "1");
      const label =
        el instanceof HTMLInputElement
          ? el.value
          : (el.textContent ?? "").trim();
      return { found: true, kind, label: label.slice(0, 80) };
    }

    const explicit = document.querySelector(
      "button[type='submit'], input[type='submit']",
    );
    if (explicit) return tag(explicit, "explicit");

    const candidates = Array.from(
      document.querySelectorAll(
        "button, input[type='button'], a[role='button'], [role='button']",
      ),
    );
    for (const el of candidates) {
      const t =
        el instanceof HTMLInputElement
          ? el.value
          : (el.textContent ?? "").trim();
      if (t && KEYWORDS.test(t)) return tag(el, "text-match");
    }
    return { found: false } as const;
  })) as
    | { found: true; kind: "explicit" | "text-match"; label: string }
    | { found: false };

  if (!tagged.found) {
    throw new Error("Could not locate a submit button on the page.");
  }

  // 2. Snapshot pre-click state so we only count *new* signals.
  const beforeUrl = page.url();
  const beforeHadSuccessText = (await page.evaluate((reSource) => {
    return new RegExp(reSource, "i").test(document.body?.innerText || "");
  }, SUCCESS_TEXT_RE_SOURCE)) as boolean;

  // 3. Listen for form-submission responses. We only count POST/PUT/
  //    PATCH with 2xx/3xx — a 4xx is server-side validation rejection
  //    and means the form was NOT accepted.
  let resolveFormResponse: (() => void) | null = null;
  const formResponsePromise = new Promise<void>((r) => {
    resolveFormResponse = r;
  });
  const onResponse = (resp: PWResponse) => {
    try {
      const method = resp.request().method().toUpperCase();
      if (method !== "POST" && method !== "PUT" && method !== "PATCH") return;
      const status = resp.status();
      if (status >= 200 && status < 400) {
        resolveFormResponse?.();
      }
    } catch {
      // ignore
    }
  };
  page.on("response", onResponse);

  let confirmation: SubmitResult["confirmation"] = "timeout";
  let blockedReason: string | undefined;

  try {
    // 4. Click. We don't `await Promise.all([waitForX, click])` because
    //    several real-world forms post via XHR and never navigate; we
    //    instead start the wait *after* the click and race signals.
    await page.locator('[data-uv-submit-target="1"]').click({
      timeout: clickTimeout,
    });

    // 5. Race positive confirmation signals.
    const successTextSignal: Promise<SubmitResult["confirmation"]> =
      beforeHadSuccessText
        ? // Pre-existing text disqualifies this signal entirely; never
          // resolve so it doesn't win the race.
          new Promise<SubmitResult["confirmation"]>(() => {})
        : page
            .waitForFunction(
              (reSource) => {
                const re = new RegExp(reSource, "i");
                return re.test(document.body?.innerText || "");
              },
              SUCCESS_TEXT_RE_SOURCE,
              { timeout: confirmTimeout },
            )
            .then(() => "success-text" as const);

    confirmation = await Promise.race<SubmitResult["confirmation"]>([
      withTimeout(formResponsePromise, confirmTimeout).then(
        () => "form-response" as const,
      ),
      page
        .waitForURL((u) => u.toString() !== beforeUrl, {
          timeout: confirmTimeout,
        })
        .then(() => "url-changed" as const),
      successTextSignal,
    ]).catch(() => "timeout" as const);

    // 6. Negative gate. If the post-click state looks like a captcha
    //    interstitial, an "access denied" page, or a Cloudflare challenge,
    //    override any positive signal. This catches the common case where
    //    a "URL changed" or "form-response" actually went to a challenge
    //    page rather than a real success page.
    if (confirmation !== "timeout") {
      const checked = await detectBlocked(page);
      if (checked) {
        blockedReason = checked;
        confirmation = "blocked";
      }
    }
  } finally {
    page.off("response", onResponse);
  }

  const result: SubmitResult = {
    submitted:
      confirmation !== "timeout" && confirmation !== "blocked",
    confirmation,
    buttonKind: tagged.kind,
    buttonLabel: tagged.label,
    finalUrl: page.url(),
    ...(blockedReason ? { blockedReason } : {}),
  };

  logger.info(
    {
      buttonKind: result.buttonKind,
      buttonLabel: result.buttonLabel,
      confirmation: result.confirmation,
      submitted: result.submitted,
      finalUrl: result.finalUrl,
      blockedReason: result.blockedReason ?? null,
    },
    "playwright_submit_finished",
  );

  return result;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function detectBlocked(page: Page): Promise<string | null> {
  const url = page.url();
  if (BLOCKED_URL_RE.test(url)) {
    return `URL looks like a challenge/blocked page: ${url}`;
  }
  try {
    const hit = (await page.evaluate((reSource) => {
      const re = new RegExp(reSource, "i");
      const text = (document.body?.innerText || "").toLowerCase();
      const title = (document.title || "").toLowerCase();
      if (re.test(text) || re.test(title)) return "text";
      const captchaIframe = document.querySelector(
        'iframe[src*="captcha"], iframe[src*="hcaptcha"], iframe[src*="recaptcha"], iframe[src*="turnstile"]',
      );
      if (captchaIframe) return "captcha-iframe";
      return null;
    }, BLOCKED_BODY_RE_SOURCE)) as string | null;
    if (hit === "text") return "Page text matches captcha/blocked pattern.";
    if (hit === "captcha-iframe") return "Captcha iframe detected on page.";
  } catch {
    // If we can't evaluate (page closed, navigation in flight), don't
    // claim blocked — the caller's other signals are the source of truth.
  }
  return null;
}

function withTimeout(p: Promise<void>, ms: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(
      () => {
        clearTimeout(t);
        resolve();
      },
      (err) => {
        clearTimeout(t);
        reject(err);
      },
    );
  });
}
