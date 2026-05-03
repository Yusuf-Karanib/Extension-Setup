// Playwright form filler.
//
// Sibling to lib/worker.ts (which uses Puppeteer + page.type for the popup
// Mass Submit batches). This module is invoked from /api/process, which is
// driven by the submission_queue Edge Function. It diverges from the
// puppeteer worker in three ways the queue spec asked for:
//
//   1. Uses Playwright's `locator.fill()` and `locator.selectOption()`
//      rather than the keystroke-by-keystroke `page.type` flow. fill()
//      handles framework-controlled inputs (React, Vue) more reliably
//      because Playwright dispatches the synthetic events frameworks
//      expect.
//   2. Splits short fields (heuristic/AI map) from "essay" textareas. For
//      essays — anything whose label looks like "Why are you a good fit?",
//      "Tell us about yourself", "Cover letter", or whose textarea has
//      rows >= 4 / minlength >= 200 — we pause the fill, take a snapshot
//      of the page context (title, h1, the field's own label), and call
//      OpenAI to generate an answer rooted in the vault.
//   3. Skips submission. /api/process is a navigate+fill checkpoint;
//      whether to auto-submit is a queue-level policy decision and lives
//      in a follow-up.
//
// The flat-vault + heuristic/AI mapping primitives are imported from
// lib/fieldMapper.ts so both worker pipelines share one source of truth.

import type { Page } from "playwright";
import {
  aiMap,
  flattenVault,
  heuristicMap,
  type FormFieldDescriptor,
} from "./fieldMapper";
import { logger } from "./logger";

// Field that's worth feeding into the heuristic/AI mapper as a "short"
// answer. Selects are split out because Playwright fills them via
// selectOption rather than fill.
interface ShortField extends FormFieldDescriptor {
  isSelect: false;
}

interface SelectField extends FormFieldDescriptor {
  isSelect: true;
  optionLabels: { value: string; label: string }[];
}

interface EssayField {
  selector: string;
  label: string;
  placeholder: string;
  ariaLabel: string;
  minLength: number;
  rows: number;
}

interface PageContext {
  title: string;
  url: string;
  h1: string;
  description: string;
}

export interface FillOptions {
  openaiKey?: string;
  // Caps so a malicious page can't pin the worker forever.
  maxFields?: number;
  perFieldTimeoutMs?: number;
  essayTimeoutMs?: number;
}

export interface FillResult {
  fieldsDetected: number;
  shortFilled: number;
  selectsFilled: number;
  essaysGenerated: number;
  essaysFailed: number;
}

const DEFAULTS: Required<Omit<FillOptions, "openaiKey">> = {
  maxFields: 60,
  perFieldTimeoutMs: 5_000,
  essayTimeoutMs: 30_000,
};

const ESSAY_LABEL_RE =
  /(why\s+(are|do)\s+you|tell\s+us\s+(about|why)|cover\s+letter|describe|elevator\s+pitch|essay|motivation|what\s+makes\s+you|good\s+fit)/i;

export async function fillForm(
  page: Page,
  vault: unknown,
  options: FillOptions = {},
): Promise<FillResult> {
  const opts = { ...DEFAULTS, ...options };
  const flat = flattenVault(vault);

  // 1. Snapshot the page (for essay context) and tag every fillable
  //    element with a stable data attribute. Tagging once lets us address
  //    elements via `[data-uv-fill-id="…"]` instead of fragile
  //    nth-of-type selectors that can drift between Playwright actions.
  const { ctx, shortFields, selectFields, essayFields } = await page.evaluate(
    ({ maxFields, essayLabelRe }) => {
      const SKIP_INPUT_TYPES = new Set([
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
      const re = new RegExp(essayLabelRe, "i");

      function labelFor(
        el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
      ): string {
        if (el.id) {
          const lbl = document.querySelector(
            `label[for="${CSS.escape(el.id)}"]`,
          );
          if (lbl?.textContent) return lbl.textContent.trim().slice(0, 200);
        }
        const wrap = el.closest("label");
        if (wrap?.textContent) return wrap.textContent.trim().slice(0, 200);
        return "";
      }

      function isVisible(
        el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
      ): boolean {
        if (el.disabled) return false;
        if ("readOnly" in el && (el as HTMLInputElement).readOnly) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }

      const shortFields: any[] = [];
      const selectFields: any[] = [];
      const essayFields: any[] = [];
      let i = 0;

      const els = Array.from(
        document.querySelectorAll("input, textarea, select"),
      ) as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[];

      for (const el of els) {
        if (i >= maxFields) break;
        if (!isVisible(el)) continue;
        if (
          el instanceof HTMLInputElement &&
          SKIP_INPUT_TYPES.has((el.type || "text").toLowerCase())
        ) {
          continue;
        }

        const id = `uv-fill-${i++}`;
        el.setAttribute("data-uv-fill-id", id);
        const selector = `[data-uv-fill-id="${id}"]`;
        const label = labelFor(el);
        const ariaLabel = el.getAttribute("aria-label") || "";
        const placeholder =
          el instanceof HTMLSelectElement
            ? ""
            : (el as HTMLInputElement | HTMLTextAreaElement).placeholder || "";
        const name = (el as HTMLInputElement).name || "";
        const elId = el.id || "";

        if (el instanceof HTMLSelectElement) {
          const optionLabels = Array.from(el.options)
            .filter((o) => !o.disabled && o.value !== "")
            .slice(0, 50) // cap to avoid prompt bloat
            .map((o) => ({
              value: o.value,
              label: (o.textContent || "").trim().slice(0, 80),
            }));
          selectFields.push({
            selector,
            type: "select",
            name: name || undefined,
            id: elId || undefined,
            ariaLabel: ariaLabel || undefined,
            placeholder: undefined,
            label: label || undefined,
            optionLabels,
            isSelect: true,
          });
          continue;
        }

        if (el instanceof HTMLTextAreaElement) {
          const rows = el.rows || 0;
          const minLengthAttr = parseInt(
            el.getAttribute("minlength") || "0",
            10,
          );
          const looksLikeEssay =
            re.test([label, ariaLabel, placeholder, name, elId].join(" ")) ||
            rows >= 4 ||
            minLengthAttr >= 200;
          if (looksLikeEssay) {
            essayFields.push({
              selector,
              label: label || "",
              placeholder: placeholder || "",
              ariaLabel: ariaLabel || "",
              minLength: minLengthAttr || 0,
              rows,
            });
            continue;
          }
        }

        const type = (
          (el as HTMLInputElement).type ?? "text"
        ).toLowerCase();
        shortFields.push({
          selector,
          type,
          name: name || undefined,
          id: elId || undefined,
          ariaLabel: ariaLabel || undefined,
          placeholder: placeholder || undefined,
          label: label || undefined,
          isSelect: false,
        });
      }

      const ctx = {
        title: (document.title || "").slice(0, 240),
        url: location.href,
        h1: (document.querySelector("h1")?.textContent || "")
          .trim()
          .slice(0, 240),
        description:
          (
            document.querySelector('meta[name="description"]') as HTMLMetaElement | null
          )?.content?.slice(0, 480) || "",
      };

      return { ctx, shortFields, selectFields, essayFields };
    },
    {
      maxFields: opts.maxFields,
      essayLabelRe: ESSAY_LABEL_RE.source,
    },
  ) as {
    ctx: PageContext;
    shortFields: ShortField[];
    selectFields: SelectField[];
    essayFields: EssayField[];
  };

  const totalDetected =
    shortFields.length + selectFields.length + essayFields.length;

  // 2. Map short fields (text inputs + non-essay textareas) using the
  //    shared heuristic mapper, optionally overlaid with an OpenAI pass.
  //    Critical: the AI response is untrusted — it could hallucinate
  //    selectors that map to selects or essay textareas. Allowlist its
  //    output against the short-field selector set so selectOption-only
  //    elements never end up in the locator.fill() loop.
  let plan = heuristicMap(shortFields, flat);
  const shortSelectorSet = new Set(shortFields.map((f) => f.selector));
  if (opts.openaiKey && shortFields.length > 0) {
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 20_000);
      const ai = await aiMap(shortFields, flat, opts.openaiKey, ac.signal);
      clearTimeout(t);
      let dropped = 0;
      for (const [k, v] of ai) {
        if (shortSelectorSet.has(k)) {
          plan.set(k, v);
        } else {
          dropped++;
        }
      }
      if (dropped > 0) {
        logger.info(
          { dropped },
          "playwright_filler_ai_map_dropped_unknown_selectors",
        );
      }
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        "playwright_filler_ai_map_failed",
      );
    }
  }

  // 3. Fill short fields with locator.fill().
  let shortFilled = 0;
  for (const [selector, value] of plan) {
    try {
      const loc = page.locator(selector);
      await loc.fill(value, { timeout: opts.perFieldTimeoutMs });
      shortFilled++;
    } catch (err) {
      logger.debug(
        { selector, err: err instanceof Error ? err.message : String(err) },
        "playwright_filler_fill_failed",
      );
    }
  }

  // 4. Selects: choose the option whose label/value matches the mapped
  //    vault value most closely. We don't ask AI here; the heuristic
  //    mapper already produced a string, and we let Playwright's
  //    selectOption resolve it (by value, then by label).
  let selectsFilled = 0;
  if (selectFields.length > 0) {
    const selectPlan = heuristicMap(selectFields, flat);
    for (const f of selectFields) {
      const desired = selectPlan.get(f.selector);
      if (!desired) continue;
      const desiredLc = desired.toLowerCase();
      const match = f.optionLabels.find(
        (o) =>
          o.value.toLowerCase() === desiredLc ||
          o.label.toLowerCase() === desiredLc ||
          o.label.toLowerCase().includes(desiredLc),
      );
      if (!match) continue;
      try {
        await page
          .locator(f.selector)
          .selectOption(
            { value: match.value },
            { timeout: opts.perFieldTimeoutMs },
          );
        selectsFilled++;
      } catch (err) {
        logger.debug(
          {
            selector: f.selector,
            err: err instanceof Error ? err.message : String(err),
          },
          "playwright_filler_select_failed",
        );
      }
    }
  }

  // 5. Essay textareas: pause, generate, inject. Each essay is
  //    independent; one OpenAI failure doesn't block the rest.
  let essaysGenerated = 0;
  let essaysFailed = 0;
  if (essayFields.length > 0) {
    if (!opts.openaiKey) {
      logger.info(
        { count: essayFields.length },
        "playwright_filler_essays_skipped_no_openai_key",
      );
    } else {
      // Redact sensitive-looking keys before they are shipped to OpenAI.
      // The page DOM is attacker-controlled, so a malicious "essay" prompt
      // could try to coax the model into echoing unrelated vault values.
      // We keep the LLM-side risk small by only sending fields that are
      // clearly form-answer material.
      const safeFlat = redactSensitiveKeys(flat);
      for (const ef of essayFields) {
        try {
          const text = await generateEssayAnswer(
            ef,
            ctx,
            safeFlat,
            opts.openaiKey,
            opts.essayTimeoutMs,
          );
          if (!text) {
            essaysFailed++;
            continue;
          }
          await page
            .locator(ef.selector)
            .fill(text, { timeout: opts.perFieldTimeoutMs });
          essaysGenerated++;
        } catch (err) {
          essaysFailed++;
          logger.warn(
            {
              selector: ef.selector,
              err: err instanceof Error ? err.message : String(err),
            },
            "playwright_filler_essay_failed",
          );
        }
      }
    }
  }

  return {
    fieldsDetected: totalDetected,
    shortFilled,
    selectsFilled,
    essaysGenerated,
    essaysFailed,
  };
}

// ---------------------------------------------------------------------------
// Sensitive-key denylist for essay prompts. Anything resembling a secret
// (auth token, payment data, government id, security answer) is dropped
// before we hand the vault to OpenAI. The form-fill path never *needs*
// these — they would not be appropriate answers to an essay textarea.
const SENSITIVE_KEY_RE =
  /(password|passcode|pwd|secret|token|api[_\s-]?key|ssn|sin|tax[_\s-]?id|ein|nin|passport|drivers?[_\s-]?license|credit[_\s-]?card|card[_\s-]?number|cvv|cvc|iban|routing|account[_\s-]?number|bank|dob|date[_\s-]?of[_\s-]?birth|mother|security[_\s-]?(question|answer))/i;

function redactSensitiveKeys(
  flat: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(flat)) {
    if (SENSITIVE_KEY_RE.test(k)) continue;
    out[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Essay generation
//
// We give the model just enough context to write a grounded answer:
//   - The question itself (label/placeholder/aria-label).
//   - A small page snapshot (title, h1, meta description, URL host) so the
//     answer is tailored to the company/role/listing.
//   - The flat vault, so the answer pulls from real user details rather
//     than inventing them.
//
// Output is constrained: plain text only, length-bounded, JSON envelope
// makes parsing trivial. The model is instructed to refuse to fabricate
// information that isn't in the vault.
// ---------------------------------------------------------------------------
async function generateEssayAnswer(
  field: EssayField,
  ctx: PageContext,
  flat: Record<string, string>,
  openaiKey: string,
  timeoutMs: number,
): Promise<string> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const question =
      field.label || field.placeholder || field.ariaLabel || "Open response";
    const targetLength = Math.max(field.minLength || 0, 600);

    const system = [
      "You are filling a single open-ended question on a web form on behalf of a user.",
      "Write a first-person answer that is concise, specific, and rooted in the user's vault.",
      "Do not fabricate employers, schools, dates, metrics, or facts that are not present in the vault.",
      "If the vault lacks the detail needed for a strong answer, write a shorter honest answer instead of inventing facts.",
      "Plain prose only — no markdown, headings, bullet points, or quotation marks around the answer.",
      `Aim for roughly ${targetLength} characters; never exceed 2000.`,
    ].join(" ");

    const user = [
      "QUESTION:",
      question,
      "",
      "PAGE CONTEXT:",
      JSON.stringify(ctx),
      "",
      "USER VAULT (flat key/value):",
      JSON.stringify(flat),
      "",
      'Return JSON: {"answer": "<the answer>"}.',
    ].join("\n");

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        response_format: { type: "json_object" },
        temperature: 0.4,
      }),
      signal: ac.signal,
    });
    if (!res.ok) {
      throw new Error(`OpenAI returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const raw = data.choices?.[0]?.message?.content ?? "{}";
    let parsed: { answer?: unknown };
    try {
      parsed = JSON.parse(raw) as { answer?: unknown };
    } catch {
      return "";
    }
    const answer = typeof parsed.answer === "string" ? parsed.answer.trim() : "";
    return answer.slice(0, 2000);
  } finally {
    clearTimeout(t);
  }
}
