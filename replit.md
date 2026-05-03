# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Contains a Chrome Extension (Manifest V3) built with Vite + React + TypeScript + Tailwind CSS.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle for API server)

## Artifacts

### Chrome Extension (`artifacts/chrome-extension`)
- **Type**: React + Vite + TypeScript + Tailwind CSS
- **Target**: Chrome Extension Manifest V3
- **Permissions**: `storage`, `activeTab`, `scripting`
- **Entry points**:
  - `popup.html` + `src/main.tsx` → popup UI (Universal Vault — 4 profile tabs + Q&A + Networking; PDF importer; Mass Submit queue)
    - **Networking tab** (`NetworkingPanel` in `Popup.tsx`): reads active tab via `chrome.tabs.query`, runs `guessCompanyFromTitle()` heuristic (`Role at|@ Company` regex → split on `|·-—`, prefer shorter side, strip `careers/jobs/hiring/apply` via `stripAtsSuffixes`), editable company input. "Find recruiters & hiring managers" → background `FIND_CONTACTS` (domainType: `Job`) returns up to 3 LLM-suggested contacts + always-present `site:linkedin.com/in` Google search URL fallback. Per-contact "Generate referral request" → `DRAFT_OUTREACH` with `intent: "referral"` (new) producing a 2–4 sentence, <600-char LinkedIn DM. Editable textarea, Copy / Open LinkedIn (`"name" "company" site:linkedin.com/in` Google search) / Regenerate. Per-contact state keyed by `${index}::${name}::${role}` to prevent collisions on duplicate model emissions; `sessionRef` monotonic id discards stale FIND/DRAFT responses if the user re-runs Find-Contacts mid-flight. Bypasses content-script privacy/dealbreaker gates (popup is user-initiated).
  - `dashboard.html` + `src/dashboard-entry.tsx` → full-page Application Tracker (Kanban)
  - `src/content.ts` → content script (IIFE bundle, autofill on any web form)
    - **Required-field validation layer** (post-autofill): after every autofill kickoff (in-page button click + `TRIGGER_AUTOFILL` message handler, top-frame only), `scheduleRequiredFieldValidation()` tails off the live `autoFillQueue` via `session.finally` with a 250ms settle-debounce + 4s wall-clock fallback (cancelled when queue settles via separate `fallbackTimer` handle, gated by `fired` latch to prevent double-fire). `validateRequiredFields()` walks `[document, ...managedRoots]` finding empty fields marked required via native `required`, `aria-required="true"`, or asterisk in associated label (resolved via `el.getRootNode().querySelector(label[for=...])`, `closest("label")`, and `aria-labelledby` `getElementById` — all root-aware so shadow-DOM forms work). Visibility filter (`isVisibleEditable`) rejects disabled, readonly inputs/textareas, hidden/submit/button/reset/image input types, zero-rect, and `display:none`/`visibility:hidden` via computed style. Empty check (`isFieldEmpty`) handles trimmed text, checkbox `!checked`, radio-group emptiness via `name` scoped to `el.form ?? el.getRootNode()` with `CSS.escape`, file `!files.length`, and select empty `value`. Radio groups dedup via `${formId}::name` so a 4-button group counts once. Each empty field gets `data-uv-required-empty=""`; `REQUIRED_HIGHLIGHT_CSS` (orange `#f97316` 2s pulsing keyframes box-shadow + outline) is re-injected per scope (`document.head` AND every `ShadowRoot`) since CSS does not cross shadow boundaries. Closed-shadow toast (orange `hsl(24 95% 53%)` palette, warning-triangle SVG) shows "N fields require your manual input" with 6s auto-dismiss + manual close. **Live un-highlight**: `installRequiredHighlightSelfClear()` registers delegated `input`+`change` listeners at `document` capture phase, gated on `event.isTrusted`, uses `composedPath()[0]` for the real target across shadow boundaries, re-checks `isFieldEmpty` before clearing (typing-then-erasing keeps highlight), and special-cases checked radios by stripping the attr from all peers in the group. Privacy-gated: validation hard-skips when `extensionDisabled` or `dealbreakerBlocked`.
- **manifest.json**: lives in `public/` and is copied to `dist/` on build
- **Build output**: `dist/` — load this folder as an unpacked Chrome Extension
- **Shared modules**:
  - `src/lib/vault.ts` — vault types, storage helpers (`loadFromStorage`/`saveToStorage`/`watchStorage`), and `mergeParsedIntoVault` merger
  - `src/lib/dealbreakers.ts` — user dealbreaker prefs (min salary, remote-only, sponsorship-required) stored at `universal_vault_dealbreakers` separate from the vault; pure `evaluateDealbreakers()` returns violations consumed by the content script to render a top red banner and hard-block all autofill paths (`enqueueAutoFill`, `autoFillAllMatched`, `processInput`, `showButton`)
  - `src/lib/progress-detection.ts` — pure progress detector for ATS multi-step flows. `detectProgress(root)` tries ARIA progressbar → Workday `data-automation-id` pills → Greenhouse step list → Lever `posting-progress` → generic `aria-current="step"` list → headings text-scan (requires explicit `step/page/section` prefix to avoid false positives). Returns `{currentStep, totalSteps, label?, source}`. Content script renders a closed-shadow-DOM HUD pinned top-center (z-index 2147483645, sits below the dealbreaker banner at 2147483646), branded gradient progress bar with step counter / label / percent. Lifecycle: `evaluateProgress()` is privacy-gated, jobs-only, and short-circuits when `dealbreakerBlocked` is true. `watchProgressMutations()` installs a body-scope MutationObserver filtered to `aria-current/aria-valuenow/aria-valuemax/class/data-automation-id` with rAF coalescing. Closed-shadow handle is captured at mount (since `host.shadowRoot` is null for closed roots). Privacy-disable path tears down the HUD and disconnects the observer; un-blacklist re-attaches both.
  - `src/lib/post-submission.ts` — pure detection helpers for ATS Thank-You / Application Received pages (`detectSuccessState` via URL + page-text patterns, `extractConfirmationNumber` via labeled-token regex). Content script persists the inserted application id to sessionStorage (`uv:pendingConfirmation:{origin}`, 30-min TTL) on RECORD_APPLICATION success, then `scanForPostSubmission()` runs on init / SPA nav / immediate post-submit timer. Background `RECORD_APPLICATION_CONFIRMATION` handler validates the id is UUID-shaped, pre-reads existing notes (hard-aborts on non-2xx to avoid clobber), then PATCHes `/rest/v1/applications?id=eq.X` prepending `Confirmation: X\nSuccess page: <url>` to existing notes. Failures keep the pending entry so the next nav retries; only `no-row` / `no-supabase-config` / `invalid-payload` clear permanently.
  - `src/lib/pdf.ts` — pdf.js text extraction (lazy-loaded by DocumentParser to keep popup bundle small)
  - `src/lib/vault-parser.ts` — calls the Supabase Edge Function `parse-document`
  - `src/components/DocumentParser.tsx` — drag-drop PDF importer mounted in the popup
- **External services**:
  - Supabase (via `src/lib/supabase.ts`) — reads from `applications` table for the tracker, invokes `parse-document` Edge Function for PDF import
  - Required env vars: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (baked into build at compile time, must rebuild after changing)
  - Expected `applications` schema: `id`, `company_name`, `domain` (`Job` | `Rental` | `Startup` | `Freelance`), `status` (`Draft` | `Applied` | `Interview/Negotiation` | `Rejected`), `date_applied`, optional `notes`, `url`, `created_at`
  - Reference Edge Function lives at `supabase/functions/parse-document/index.ts` — deploy with `supabase functions deploy parse-document` (keep JWT verification ON; the supabase-js client auto-attaches the anon key) and set `OPENAI_API_KEY` as a Supabase project secret

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally
- `pnpm --filter @workspace/chrome-extension run build:ext` — build the Chrome Extension into `dist/`

## Chrome Extension Build

The extension uses two separate Vite configs:
1. `vite.config.ts` — builds popup UI (React, ES module format)
2. `vite.content.config.ts` — builds content script as IIFE (browser-compatible)

Run `pnpm --filter @workspace/chrome-extension run build:ext` to produce the `dist/` folder. Then in Chrome:
1. Go to `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked** and select the `artifacts/chrome-extension/dist/` folder

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
