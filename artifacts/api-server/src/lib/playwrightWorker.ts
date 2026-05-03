// Playwright-based navigator with stealth.
//
// A second worker pipeline alongside lib/worker.ts (which uses Puppeteer
// for the popup-driven Mass Submit batches). This one is invoked from the
// /api/process endpoint, which is in turn called by the
// dispatch-submission-queue Edge Function. The choice of Playwright is per
// the queue spec — we get cross-browser support and built-in auto-waiting,
// and `playwright-extra` lets us layer the puppeteer-extra stealth plugin
// to evade common bot-detection fingerprints.
//
// Scope of this initial cut: launch, navigate, return basic page info.
// Form fill + submit live in lib/worker.ts; that pipeline can be swapped
// onto Playwright in a follow-up once the queue end-to-end is proven.

/// <reference lib="dom" />

import { execSync } from "node:child_process";
import { chromium as chromiumExtra } from "playwright-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import type { Browser, Page } from "playwright";
import { logger } from "./logger";
import { fillForm, type FillOptions, type FillResult } from "./playwrightFiller";

// puppeteer-extra-plugin-stealth registers a bundle of evasions
// (navigator.webdriver, chrome.runtime, languages, etc.). Calling .use()
// once at module load is enough — playwright-extra forwards plugin hooks
// into every chromium.launch() afterwards.
chromiumExtra.use(StealthPlugin());

let browserPromise: Promise<Browser> | null = null;

function resolveExecutablePath(): string | undefined {
  const env = process.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"];
  if (env && env.length > 0) return env;
  // Reuse the same system chromium the puppeteer worker resolves. Avoids
  // requiring `npx playwright install` in this Replit/NixOS environment
  // where the system binary is already present and runnable.
  for (const candidate of ["chromium", "chromium-browser", "google-chrome"]) {
    try {
      const path = execSync(`which ${candidate}`, {
        stdio: ["ignore", "pipe", "ignore"],
      })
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
    browserPromise = chromiumExtra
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
        // Reset so the next request can retry after the operator fixes the
        // environment (installs chromium, sets PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        // etc.).
        browserPromise = null;
        throw err;
      });
  }
  return browserPromise;
}

export interface NavigateResult {
  finalUrl: string;
  title: string;
  statusCode: number | null;
  loadMs: number;
}

export interface NavigateOptions {
  // Soft cap on how long Playwright waits for the page to reach the
  // "domcontentloaded" lifecycle event. The submission_queue worker should
  // never block the HTTP response on this — it dispatches asynchronously.
  timeoutMs?: number;
}

export async function navigate(
  targetUrl: string,
  options: NavigateOptions = {},
): Promise<NavigateResult> {
  const browser = await getBrowser();
  // Each request gets its own incognito context so cookies/storage from one
  // request don't leak into the next. Stealth evasions are applied per
  // page.
  const ctx = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
    viewport: { width: 1280, height: 800 },
  });
  try {
    const page = await ctx.newPage();
    const startedAt = Date.now();
    const response = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs ?? 30_000,
    });
    const title = await page.title().catch(() => "");
    const finalUrl = page.url();
    const result: NavigateResult = {
      finalUrl,
      title,
      statusCode: response?.status() ?? null,
      loadMs: Date.now() - startedAt,
    };
    logger.info(
      {
        targetUrl,
        finalUrl: result.finalUrl,
        statusCode: result.statusCode,
        loadMs: result.loadMs,
      },
      "playwright_navigate_succeeded",
    );
    return result;
  } finally {
    // Always close the context, even on error, to avoid leaking pages.
    await ctx.close().catch(() => {});
  }
}

export interface NavigateAndFillResult extends NavigateResult {
  fill: FillResult;
}

// Navigate + fill in a single browser context. Splitting this out from
// `navigate` keeps the simple "just go to the URL" path available for
// callers that haven't wired vault data yet, while letting /api/process
// drive the full pipeline once a plaintext vault is available.
export async function navigateAndFill(
  targetUrl: string,
  vault: unknown,
  options: FillOptions & NavigateOptions = {},
): Promise<NavigateAndFillResult> {
  const browser = await getBrowser();
  const ctx = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
    viewport: { width: 1280, height: 800 },
  });
  try {
    const page: Page = await ctx.newPage();
    const startedAt = Date.now();
    const response = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs ?? 30_000,
    });
    const fill = await fillForm(page, vault, options);
    const title = await page.title().catch(() => "");
    const finalUrl = page.url();
    const result: NavigateAndFillResult = {
      finalUrl,
      title,
      statusCode: response?.status() ?? null,
      loadMs: Date.now() - startedAt,
      fill,
    };
    logger.info(
      {
        targetUrl,
        finalUrl,
        statusCode: result.statusCode,
        loadMs: result.loadMs,
        fieldsDetected: fill.fieldsDetected,
        shortFilled: fill.shortFilled,
        selectsFilled: fill.selectsFilled,
        essaysGenerated: fill.essaysGenerated,
        essaysFailed: fill.essaysFailed,
      },
      "playwright_navigate_and_fill_succeeded",
    );
    return result;
  } finally {
    await ctx.close().catch(() => {});
  }
}
