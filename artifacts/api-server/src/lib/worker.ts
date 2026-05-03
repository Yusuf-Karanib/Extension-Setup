/// <reference lib="dom" />
// Puppeteer-driven submission worker. Each call to runJobUrl owns a
// fresh page on a shared, lazily-launched browser. Submitting fully
// server-side is intentionally aggressive — see the disclaimer surfaced
// in the popup UI for the policy/risk implications.

import { execSync } from "node:child_process";
import puppeteer, { type Browser } from "puppeteer";
import {
  aiMap,
  flattenVault,
  heuristicMap,
  type FormFieldDescriptor,
} from "./fieldMapper";
import { logger } from "./logger";
import { assertSafeTargetUrlAsync } from "./security";

let browserPromise: Promise<Browser> | null = null;

// Resolve a Chromium binary at module-load time. Replit's NixOS sandbox
// ships chromium via `nix` and the bundled puppeteer download is missing
// shared libs (glib, nss…). Preferring the system binary when present
// gives us a runnable browser everywhere.
function resolveExecutablePath(): string | undefined {
  const env = process.env["PUPPETEER_EXECUTABLE_PATH"];
  if (env && env.length > 0) return env;
  for (const candidate of ["chromium", "chromium-browser", "google-chrome"]) {
    try {
      const path = execSync(`which ${candidate}`, { stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim();
      if (path) return path;
    } catch {
      // try next
    }
  }
  return undefined;
}

const EXECUTABLE_PATH = resolveExecutablePath();

async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = puppeteer
      .launch({
        headless: true,
        ...(EXECUTABLE_PATH ? { executablePath: EXECUTABLE_PATH } : {}),
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
        ],
      })
      .catch((err) => {
        // Reset so the next request can retry (e.g. after the user installs
        // a system chromium or changes PUPPETEER_EXECUTABLE_PATH).
        browserPromise = null;
        throw err;
      });
  }
  return browserPromise;
}

export interface JobUrlOutcome {
  filled: number;
  submitted: boolean;
  fieldsDetected: number;
}

const NAV_TIMEOUT_MS = 30_000;
const POST_SUBMIT_TIMEOUT_MS = 15_000;

export async function runJobUrl(
  url: string,
  vault: unknown,
  openaiKey?: string,
): Promise<JobUrlOutcome> {
  const flat = flattenVault(vault);
  // Deep SSRF check before launching a browser tab. Catches DNS-rebinding
  // and non-canonical IP literals that the synchronous URL gate misses.
  await assertSafeTargetUrlAsync(url);
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setUserAgent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    );
    await page.setViewport({ width: 1280, height: 900 });

    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: NAV_TIMEOUT_MS,
    });

    // Tag every fillable input/textarea with a stable data attribute so
    // we can address it later without fragile querySelector paths.
    const fields: FormFieldDescriptor[] = await page.evaluate(() => {
      const SKIP_TYPES = new Set([
        "hidden",
        "submit",
        "button",
        "reset",
        "file",
        "image",
        "checkbox",
        "radio",
        "password",
      ]);
      const out: FormFieldDescriptor[] = [];
      let i = 0;
      const els = Array.from(
        document.querySelectorAll("input, textarea"),
      ) as (HTMLInputElement | HTMLTextAreaElement)[];
      for (const el of els) {
        const type = (
          (el as HTMLInputElement).type ?? "text"
        ).toLowerCase();
        if (el instanceof HTMLInputElement && SKIP_TYPES.has(type)) continue;
        if (el.disabled) continue;
        if ((el as HTMLInputElement).readOnly) continue;
        // Skip invisible fields so we don't try to type into hidden modals.
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        let labelText = "";
        if (el.id) {
          const lbl = document.querySelector(
            `label[for="${CSS.escape(el.id)}"]`,
          );
          if (lbl?.textContent) labelText = lbl.textContent.trim();
        }
        if (!labelText) {
          const wrap = el.closest("label");
          if (wrap?.textContent) labelText = wrap.textContent.trim();
        }
        labelText = labelText.slice(0, 200);

        const id = `uv-mass-${i++}`;
        el.setAttribute("data-uv-mass-id", id);
        out.push({
          selector: `[data-uv-mass-id="${id}"]`,
          type,
          name: (el as HTMLInputElement).name || undefined,
          id: el.id || undefined,
          ariaLabel: el.getAttribute("aria-label") || undefined,
          placeholder: (el as HTMLInputElement).placeholder || undefined,
          label: labelText || undefined,
        });
      }
      return out;
    });

    let plan = heuristicMap(fields, flat);
    if (openaiKey && fields.length > 0) {
      try {
        const ac = new AbortController();
        const t = setTimeout(() => ac.abort(), 20_000);
        const ai = await aiMap(fields, flat, openaiKey, ac.signal);
        clearTimeout(t);
        // AI overrides heuristic when both have a value for the same selector.
        for (const [k, v] of ai) plan.set(k, v);
      } catch (err) {
        logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          "ai_map_failed_falling_back_to_heuristic",
        );
      }
    }

    let filled = 0;
    for (const [selector, value] of plan) {
      try {
        await page.focus(selector);
        // Clear any pre-existing value before typing.
        await page.evaluate((s) => {
          const el = document.querySelector(s) as
            | HTMLInputElement
            | HTMLTextAreaElement
            | null;
          if (el) el.value = "";
        }, selector);
        await page.type(selector, value, {
          delay: 25 + Math.random() * 50,
        });
        filled++;
      } catch {
        // Per-field failures are non-fatal.
      }
    }

    // Submit detection: prefer an explicit submit input/button, fall back
    // to text-matching common CTA labels.
    const submitTagged = await page.evaluate(() => {
      const explicit = document.querySelector(
        "button[type='submit'], input[type='submit']",
      );
      if (explicit) {
        explicit.setAttribute("data-uv-submit-target", "1");
        return true;
      }
      const KEYWORDS =
        /(^|\b)(submit|apply\s*now|apply|send|continue|next|finish)(\b|$)/i;
      const candidates = Array.from(
        document.querySelectorAll("button, input[type='button'], a[role='button']"),
      );
      for (const el of candidates) {
        const t =
          el instanceof HTMLInputElement
            ? el.value
            : (el.textContent ?? "").trim();
        if (t && KEYWORDS.test(t)) {
          el.setAttribute("data-uv-submit-target", "1");
          return true;
        }
      }
      return false;
    });

    let submitted = false;
    if (submitTagged) {
      try {
        await Promise.all([
          page
            .waitForNavigation({
              timeout: POST_SUBMIT_TIMEOUT_MS,
              waitUntil: "domcontentloaded",
            })
            .catch(() => undefined),
          page.click('[data-uv-submit-target="1"]'),
        ]);
        submitted = true;
      } catch {
        // Click may fail if the button is offscreen / overlaid.
      }
    }

    return { filled, submitted, fieldsDetected: fields.length };
  } finally {
    await page.close().catch(() => undefined);
  }
}
