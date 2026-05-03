import {
  decryptVault,
  deriveVaultKey,
  encryptVault,
  fetchUserVault,
  upsertUserVault,
  type SupabaseRestCtx,
} from "./lib/supabase";

const VAULT_KEY = "universal_vault_data";
const OPENAI_KEY_STORAGE = "openai_api_key";
const ANTHROPIC_KEY_STORAGE = "anthropic_api_key";
const PROVIDER_STORAGE = "ai_provider";
const PORT_NAME = "uv-ai-generate";
const VAULT_PASSPHRASE_KEY = "vault_passphrase";
const DEVICE_ID_KEY = "uv_device_id";
const LAST_SYNCED_AT_KEY = "uv_vault_last_synced_at";
const LOCAL_UPDATED_AT_KEY = "uv_vault_local_updated_at";
const LAST_SYNC_STATUS_KEY = "uv_vault_last_sync_status";

const OPENAI_MODEL = "gpt-4o-mini";
const ANTHROPIC_MODEL = "claude-3-5-haiku-latest";
const ANTHROPIC_VERSION = "2023-06-01";

type AiProvider = "openai" | "anthropic";
const KEEPALIVE_ALARM = "uv-ai-keepalive";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "";
const SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? "";
const SUPABASE_SESSION_KEY = "supabase_session";

interface GenerateRequest {
  type: "generate";
  label: string;
  metaDescription: string;
  pageTitle: string;
  pageUrl: string;
}

interface GenerateAnswerRequest {
  type: "GENERATE_ANSWER";
  label: string;
  metaDescription?: string;
  pageTitle?: string;
  pageUrl?: string;
}

interface GenerateAnswerResponse {
  ok: boolean;
  text?: string;
  error?: string;
}

type IncomingMessage = GenerateRequest | { type: string; [k: string]: unknown };

// --- MV3 keepalive ---------------------------------------------------------
// MV3 service workers can be terminated after ~30s of inactivity. While a
// generation is in flight we periodically ping chrome.storage to keep the
// worker warm so long completions don't drop mid-stream.
let activeGenerations = 0;

function ensureKeepalive(): void {
  if (activeGenerations === 0) return;
  chrome.alarms?.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 });
}

function maybeStopKeepalive(): void {
  if (activeGenerations > 0) return;
  chrome.alarms?.clear(KEEPALIVE_ALARM);
}

chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  // Touching storage resets the SW idle timer.
  chrome.storage.local.get(null, () => void chrome.runtime.lastError);
});

function beginGeneration(): void {
  activeGenerations++;
  ensureKeepalive();
}

function endGeneration(): void {
  activeGenerations = Math.max(0, activeGenerations - 1);
  maybeStopKeepalive();
}

// --- Shared helpers --------------------------------------------------------

interface PromptInput {
  label: string;
  metaDescription: string;
  pageTitle: string;
  pageUrl: string;
}

async function loadCredentialsAndProfile(): Promise<{
  provider: AiProvider;
  apiKey?: string;
  profileText: string;
}> {
  const stored = await chrome.storage.local.get([
    OPENAI_KEY_STORAGE,
    ANTHROPIC_KEY_STORAGE,
    PROVIDER_STORAGE,
    VAULT_KEY,
  ]);
  const rawProvider = stored[PROVIDER_STORAGE] as string | undefined;
  const provider: AiProvider =
    rawProvider === "anthropic" ? "anthropic" : "openai";
  const apiKey = (
    provider === "anthropic"
      ? stored[ANTHROPIC_KEY_STORAGE]
      : stored[OPENAI_KEY_STORAGE]
  ) as string | undefined;
  const vault = stored[VAULT_KEY] as Record<string, unknown> | undefined;
  const profileText = vault
    ? JSON.stringify(vault, null, 2)
    : "(no profile saved)";
  return { provider, apiKey, profileText };
}

function missingKeyError(provider: AiProvider): string {
  const which = provider === "anthropic" ? "Anthropic" : "OpenAI";
  return `${which} API key not set. Add one in the extension's options page.`;
}

function buildMessages(
  input: PromptInput,
  profileText: string,
): { role: "system" | "user"; content: string }[] {
  const system =
    "You are an assistant that drafts concise, tailored, professional responses to open-ended application questions (cover letters, 'why are you a good fit', elevator pitches, etc). Match tone to the prompt and the company context. Do not invent facts that are not in the user's profile. Output only the response text — no preamble, headings, or markdown formatting.";
  const user = [
    `Page title: ${input.pageTitle}`,
    `Page URL: ${input.pageUrl}`,
    `Page description: ${input.metaDescription || "(none provided)"}`,
    "",
    `Question / field label: ${input.label}`,
    "",
    "User profile (JSON):",
    profileText,
    "",
    "Write a tailored response. Keep it 3–6 sentences unless the question clearly demands a longer answer.",
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

async function callOpenAiOnce(
  apiKey: string,
  messages: { role: "system" | "user"; content: string }[],
): Promise<GenerateAnswerResponse> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      temperature: 0.7,
      messages,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      error: `OpenAI request failed (${res.status}): ${text.slice(0, 240)}`,
    };
  }
  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) return { ok: false, error: "OpenAI returned an empty response." };
  return { ok: true, text };
}

async function callAnthropicOnce(
  apiKey: string,
  messages: { role: "system" | "user"; content: string }[],
): Promise<GenerateAnswerResponse> {
  const system = messages.find((m) => m.role === "system")?.content ?? "";
  const userContent = messages
    .filter((m) => m.role === "user")
    .map((m) => m.content)
    .join("\n\n");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 1024,
      temperature: 0.7,
      system,
      messages: [{ role: "user", content: userContent }],
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      error: `Anthropic request failed (${res.status}): ${text.slice(0, 240)}`,
    };
  }
  const json = (await res.json()) as {
    content?: { type?: string; text?: string }[];
  };
  const text = json.content
    ?.filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("")
    .trim();
  if (!text)
    return { ok: false, error: "Anthropic returned an empty response." };
  return { ok: true, text };
}

async function generateAnswerOnce(
  input: PromptInput,
): Promise<GenerateAnswerResponse> {
  beginGeneration();
  try {
    const { provider, apiKey, profileText } = await loadCredentialsAndProfile();
    if (!apiKey) return { ok: false, error: missingKeyError(provider) };
    const messages = buildMessages(input, profileText);
    return provider === "anthropic"
      ? await callAnthropicOnce(apiKey, messages)
      : await callOpenAiOnce(apiKey, messages);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    endGeneration();
  }
}

// --- One-shot AI_EXTRACT message handler -----------------------------------
// Used by the standalone "Add Custom Field" page: given a saved field name
// and a body of source text (resume / job posting / pasted document),
// extract a concise answer for that field. Reuses the user's configured
// provider + API key but does NOT include the vault profile (the source
// text the user pasted is the only context that should be considered).

interface AiExtractRequest {
  type: "AI_EXTRACT";
  fieldName: string;
  sourceText: string;
}

const EXTRACT_SOURCE_LIMIT = 16_000;

function buildExtractMessages(
  fieldName: string,
  sourceText: string,
): { role: "system" | "user"; content: string }[] {
  const system =
    "You extract a concise, factual answer for a single named field from a document the user provided. " +
    "Use only the supplied source text — do not invent facts. " +
    "If the source text does not contain the answer, reply with the single word: UNKNOWN. " +
    "Output only the answer text — no preamble, headings, quotes, or markdown.";
  const user = [
    `Field name: ${fieldName}`,
    "",
    "Source text:",
    sourceText.slice(0, EXTRACT_SOURCE_LIMIT),
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

// The model is instructed to return the bare token "UNKNOWN" when the
// source text doesn't contain the answer, but it sometimes ignores the
// "no preamble" instruction and emits variants like `"UNKNOWN."`, quoted
// `"UNKNOWN"`, markdown `**UNKNOWN**`, or `Unknown — not found in text`.
// We treat the response as missing whenever the first non-trivial token
// is `unknown` (case-insensitive) after stripping wrapping punctuation
// and markdown so all of those variants are caught.
function isUnknownExtraction(text: string | undefined): boolean {
  if (!text) return true;
  const stripped = text
    .trim()
    .replace(/^[*_`'"\s]+/, "")
    .replace(/[*_`'"\s.!?,;:\-—–]+$/, "")
    .trim();
  if (!stripped) return true;
  const firstToken = stripped.split(/[\s.,;:!?\-—–]+/)[0] ?? "";
  return firstToken.toLowerCase() === "unknown";
}

async function aiExtractOnce(
  fieldName: string,
  sourceText: string,
): Promise<GenerateAnswerResponse> {
  beginGeneration();
  try {
    const stored = await chrome.storage.local.get([
      OPENAI_KEY_STORAGE,
      ANTHROPIC_KEY_STORAGE,
      PROVIDER_STORAGE,
    ]);
    const rawProvider = stored[PROVIDER_STORAGE] as string | undefined;
    const provider: AiProvider =
      rawProvider === "anthropic" ? "anthropic" : "openai";
    const apiKey = (
      provider === "anthropic"
        ? stored[ANTHROPIC_KEY_STORAGE]
        : stored[OPENAI_KEY_STORAGE]
    ) as string | undefined;
    if (!apiKey) return { ok: false, error: missingKeyError(provider) };
    const messages = buildExtractMessages(fieldName, sourceText);
    const result =
      provider === "anthropic"
        ? await callAnthropicOnce(apiKey, messages)
        : await callOpenAiOnce(apiKey, messages);
    if (result.ok && isUnknownExtraction(result.text)) {
      return {
        ok: false,
        error:
          "The model could not find an answer for this field in the source text.",
      };
    }
    return result;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    endGeneration();
  }
}

// --- Keyboard shortcut: Ctrl+Enter (Cmd+Enter on Mac) ---------------------
// Registered via the manifest "commands" key. Forwards to the active tab's
// content script which then runs the same DOM mapping + auto-fill sweep that
// hovering and clicking the per-field button would, but for every matched
// input on the page at once. No popup needed.
if (typeof chrome !== "undefined" && chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener((command) => {
    if (command !== "trigger_autofill") return;
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id) return;
      // The content script is injected into all frames; sending without a
      // frameId broadcasts to every frame so iframe-hosted forms (Workday,
      // Greenhouse) get filled too. Errors are swallowed because the
      // extension is also injected into chrome:// pages where messages fail.
      // Two-tier delivery to avoid a privacy regression: only the top frame
      // is allowed to flip the session-wide consent flag (its origin is the
      // one the user actually meant). Subframes get a fill-only variant so
      // an unrelated third-party iframe on the page can't silently opt its
      // own origin into autofill for the rest of the session.
      try {
        chrome.tabs.sendMessage(
          tab.id,
          { type: "TRIGGER_AUTOFILL", source: "shortcut", persistConsent: true },
          { frameId: 0 },
          () => {
            void chrome.runtime.lastError;
          },
        );
      } catch {
        // ignore — page may not have a content script (chrome://, web store)
      }
      try {
        chrome.tabs.sendMessage(
          tab.id,
          { type: "TRIGGER_AUTOFILL", source: "shortcut", persistConsent: false },
          () => {
            void chrome.runtime.lastError;
          },
        );
      } catch {
        // ignore
      }
    });
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || (message as { type?: string }).type !== "AI_EXTRACT") {
    return false;
  }
  const req = message as AiExtractRequest;
  const fieldName = (req.fieldName ?? "").toString().trim().slice(0, 200);
  const sourceText = (req.sourceText ?? "").toString();
  if (!fieldName) {
    sendResponse({ ok: false, error: "Field name is required." });
    return false;
  }
  if (!sourceText.trim()) {
    sendResponse({ ok: false, error: "Source text is required." });
    return false;
  }
  aiExtractOnce(fieldName, sourceText)
    .then(sendResponse)
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  return true;
});

// --- One-shot GENERATE_ANSWER message handler ------------------------------
// MV3 requires returning `true` synchronously from onMessage to keep the
// sendResponse channel open for async work. The keepalive alarm above
// prevents the worker from being suspended mid-fetch.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || (message as { type?: string }).type !== "GENERATE_ANSWER") {
    return false;
  }
  const req = message as GenerateAnswerRequest;
  const input: PromptInput = {
    label: req.label || "Open-ended question",
    metaDescription: req.metaDescription ?? "",
    pageTitle: req.pageTitle ?? "",
    pageUrl: req.pageUrl ?? "",
  };
  generateAnswerOnce(input).then(sendResponse).catch((err) => {
    sendResponse({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  });
  return true; // keep the message channel open for async sendResponse
});

// --- FIND_CONTACTS + DRAFT_OUTREACH ----------------------------------------
//
// Two-step outreach feature surfaced in the content-script overlay:
//   1. FIND_CONTACTS: ask the configured LLM to suggest plausible
//      decision-makers (hiring managers / property owners / founders) for
//      a given listing. The model has no web access, so we frame this as
//      "suggest likely roles and, when confident, names of public
//      figures" and always return a Google search URL the user can click
//      through to verify. Suggestions are explicitly best-effort — the
//      content-script UI flags them as AI-generated guesses, not
//      confirmed contacts.
//   2. DRAFT_OUTREACH: given a chosen contact + the listing context,
//      draft a personalized cold email grounded in the user's vault
//      profile. Reuses the same provider + key as the existing
//      GENERATE_ANSWER path.

type OutreachDomain = "Job" | "Rental" | "Startup";

interface ContactSuggestion {
  name: string;
  role: string;
  rationale: string;
}

interface FindContactsRequest {
  type: "FIND_CONTACTS";
  orgHint: string;
  pageUrl: string;
  pageTitle: string;
  domainType: OutreachDomain;
  requirementsText?: string;
}

interface FindContactsResponse {
  ok: boolean;
  contacts?: ContactSuggestion[];
  // Always present (even on error) so the UI can offer a fallback "open
  // a Google search yourself" button when the AI path is unavailable.
  searchUrl?: string;
  error?: string;
}

interface DraftOutreachRequest {
  type: "DRAFT_OUTREACH";
  contactName: string;
  contactRole: string;
  orgHint: string;
  pageUrl: string;
  pageTitle: string;
  domainType: OutreachDomain;
  requirementsText?: string;
  /** "referral" produces a short LinkedIn DM asking for a referral
   *  to the role; "cold" (default) produces the existing 3–5 sentence
   *  cold-outreach email. The Networking tab in the popup uses
   *  "referral"; the content-script overlay continues to default to
   *  "cold" for backwards compatibility. */
  intent?: "referral" | "cold";
}

function buildContactSearchUrl(req: FindContactsRequest): string {
  const audience =
    req.domainType === "Rental"
      ? "property manager OR landlord OR leasing"
      : req.domainType === "Startup"
        ? "founder OR partner OR investor relations"
        : "hiring manager OR recruiter";
  const q = `"${req.orgHint}" ${audience} site:linkedin.com/in`;
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}

function buildFindContactsMessages(
  req: FindContactsRequest,
): { role: "system" | "user"; content: string }[] {
  const audience =
    req.domainType === "Rental"
      ? "property managers, landlords, or leasing agents"
      : req.domainType === "Startup"
        ? "founders, partners, or investor-relations contacts"
        : "hiring managers, recruiters, or engineering leaders";
  const system =
    "You suggest the most likely decision-makers for a given listing. " +
    "You do NOT have web access — only output names you are highly confident about from training data (e.g. publicly known CEOs of well-known companies). " +
    "When unsure of a real person, return the literal string \"Unknown — search to verify\" for the name and put a precise role title (e.g. \"Engineering Manager, Frontend Platform\") in the role field. " +
    'Output STRICT JSON with shape {"contacts":[{"name":"...","role":"...","rationale":"..."}]}. ' +
    "Up to 3 contacts. Rationale: one sentence explaining why this person/role is likely the right contact. No prose, no markdown.";
  const user = [
    `Domain: ${req.domainType}`,
    `Looking for: ${audience}`,
    `Organization or property: ${req.orgHint}`,
    `Page title: ${req.pageTitle}`,
    `Page URL: ${req.pageUrl}`,
    req.requirementsText
      ? `\nRequirements / description excerpt:\n${req.requirementsText.slice(0, 1500)}`
      : "",
    "",
    'Return STRICT JSON: {"contacts":[{"name":"...","role":"...","rationale":"..."}]}',
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function parseContactsJson(text: string): ContactSuggestion[] | null {
  if (!text) return null;
  // Models occasionally wrap JSON in markdown fences despite "no
  // markdown" in the prompt. Strip them defensively.
  const cleaned = text
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const arr = (parsed as { contacts?: unknown }).contacts;
  if (!Array.isArray(arr)) return null;
  const out: ContactSuggestion[] = [];
  for (const item of arr.slice(0, 3)) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = String(o.name ?? "").trim().slice(0, 200);
    const role = String(o.role ?? "").trim().slice(0, 200);
    const rationale = String(o.rationale ?? "").trim().slice(0, 400);
    if (!name && !role) continue;
    out.push({
      name: name || "Unknown — search to verify",
      role: role || "Decision-maker",
      rationale,
    });
  }
  return out.length > 0 ? out : null;
}

// OpenAI variant of callOpenAiOnce that requests JSON-mode. Anthropic
// doesn't expose a structured JSON mode on /v1/messages so we rely on
// the "STRICT JSON" instruction + parseContactsJson's fence-stripping.
async function callOpenAiJsonOnce(
  apiKey: string,
  messages: { role: "system" | "user"; content: string }[],
): Promise<GenerateAnswerResponse> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      temperature: 0.4,
      response_format: { type: "json_object" },
      messages,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      error: `OpenAI request failed (${res.status}): ${text.slice(0, 240)}`,
    };
  }
  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) return { ok: false, error: "OpenAI returned an empty response." };
  return { ok: true, text };
}

async function findContactsOnce(
  req: FindContactsRequest,
): Promise<FindContactsResponse> {
  beginGeneration();
  const searchUrl = buildContactSearchUrl(req);
  try {
    const { provider, apiKey } = await loadCredentialsAndProfile();
    if (!apiKey) {
      return { ok: false, error: missingKeyError(provider), searchUrl };
    }
    const messages = buildFindContactsMessages(req);
    const raw =
      provider === "anthropic"
        ? await callAnthropicOnce(apiKey, messages)
        : await callOpenAiJsonOnce(apiKey, messages);
    if (!raw.ok || !raw.text) {
      return {
        ok: false,
        error: raw.error ?? "Empty response from model.",
        searchUrl,
      };
    }
    const contacts = parseContactsJson(raw.text);
    if (!contacts) {
      return {
        ok: false,
        error: "Couldn't parse contact suggestions from the model output.",
        searchUrl,
      };
    }
    return { ok: true, contacts, searchUrl };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      searchUrl,
    };
  } finally {
    endGeneration();
  }
}

function buildDraftOutreachMessages(
  req: DraftOutreachRequest,
  profileText: string,
): { role: "system" | "user"; content: string }[] {
  // Branch the system prompt on intent. "referral" is much shorter
  // and tuned for LinkedIn DMs (300-char InMail-friendly), "cold" is
  // the original email-length prompt the content-script overlay uses.
  if (req.intent === "referral") {
    const system =
      "You write short, polite LinkedIn DMs requesting a referral to a specific job. " +
      "Strict constraints: 2–4 sentences, under 600 characters total (LinkedIn InMail-friendly). " +
      "Open with a one-line warm hook tying the sender's background to the recipient's company or team. " +
      "State the role the sender is interested in and ask if the recipient would be open to referring them, OR to a brief 15-minute chat. " +
      "Do NOT invent facts about the recipient. Use only facts present in the sender's profile. " +
      "Address the recipient by first name only. " +
      'Output ONLY the message body — no subject line, no greeting placeholder like "[Name]", no markdown, no preamble, no signature/sign-off line.';
    const recipientLine = req.contactRole
      ? `${req.contactName} (${req.contactRole})`
      : req.contactName;
    const user = [
      `Recipient (LinkedIn contact at the target company): ${recipientLine}`,
      `Target company: ${req.orgHint}`,
      `Job listing URL: ${req.pageUrl}`,
      `Job listing title: ${req.pageTitle}`,
      req.requirementsText
        ? `\nKey listing details:\n${req.requirementsText.slice(0, 1500)}`
        : "",
      "",
      "Sender profile (JSON):",
      profileText,
      "",
      "Write the LinkedIn DM body. End with a soft ask (referral or 15-min chat).",
    ]
      .filter(Boolean)
      .join("\n");
    return [
      { role: "system", content: system },
      { role: "user", content: user },
    ];
  }
  const style =
    req.domainType === "Rental"
      ? "rental inquiry / tour request — warm but professional"
      : req.domainType === "Startup"
        ? "investor or partner introduction — confident, specific, brief"
        : "candidate outreach — warm, specific, low-pressure ask";
  const system =
    "You write concise, personalized cold-outreach emails (3–5 sentences, ~80–140 words). " +
    "Match the sender's voice based on their profile. " +
    "Tie 1–2 specific points from the sender's profile to specific details from the listing. " +
    "Do NOT invent facts not present in the profile. " +
    "Output ONLY the email body — no subject line, no \"Hi [Name]\" salutation placeholder substitutions like \"[Your Name]\", no markdown, no preamble. " +
    `Style: ${style}.`;
  const recipientLine = req.contactRole
    ? `${req.contactName} (${req.contactRole})`
    : req.contactName;
  const user = [
    `Recipient: ${recipientLine}`,
    `Organization or property: ${req.orgHint}`,
    `Listing URL: ${req.pageUrl}`,
    `Listing title: ${req.pageTitle}`,
    req.requirementsText
      ? `\nKey listing details:\n${req.requirementsText.slice(0, 1500)}`
      : "",
    "",
    "Sender profile (JSON):",
    profileText,
    "",
    "Write the email body. Open with a specific hook tying the sender to this listing; end with a soft ask for a brief conversation or next step.",
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

async function draftOutreachOnce(
  req: DraftOutreachRequest,
): Promise<GenerateAnswerResponse> {
  beginGeneration();
  try {
    const { provider, apiKey, profileText } = await loadCredentialsAndProfile();
    if (!apiKey) return { ok: false, error: missingKeyError(provider) };
    const messages = buildDraftOutreachMessages(req, profileText);
    return provider === "anthropic"
      ? await callAnthropicOnce(apiKey, messages)
      : await callOpenAiOnce(apiKey, messages);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    endGeneration();
  }
}

function sanitizeOutreachDomain(d: unknown): OutreachDomain {
  return d === "Rental" || d === "Startup" ? d : "Job";
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || (message as { type?: string }).type !== "FIND_CONTACTS") {
    return false;
  }
  const req = message as Partial<FindContactsRequest>;
  const sanitized: FindContactsRequest = {
    type: "FIND_CONTACTS",
    orgHint:
      String(req.orgHint ?? "").trim().slice(0, 200) ||
      "(unknown organization)",
    pageUrl: String(req.pageUrl ?? "").slice(0, 500),
    pageTitle: String(req.pageTitle ?? "").slice(0, 300),
    domainType: sanitizeOutreachDomain(req.domainType),
    requirementsText:
      typeof req.requirementsText === "string"
        ? req.requirementsText.slice(0, 4000)
        : undefined,
  };
  findContactsOnce(sanitized)
    .then(sendResponse)
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  return true;
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || (message as { type?: string }).type !== "DRAFT_OUTREACH") {
    return false;
  }
  const req = message as Partial<DraftOutreachRequest>;
  const contactName = String(req.contactName ?? "").trim().slice(0, 200);
  if (!contactName) {
    sendResponse({ ok: false, error: "Contact name is required." });
    return false;
  }
  const sanitized: DraftOutreachRequest = {
    type: "DRAFT_OUTREACH",
    contactName,
    contactRole: String(req.contactRole ?? "").trim().slice(0, 200),
    orgHint:
      String(req.orgHint ?? "").trim().slice(0, 200) ||
      "(unknown organization)",
    pageUrl: String(req.pageUrl ?? "").slice(0, 500),
    pageTitle: String(req.pageTitle ?? "").slice(0, 300),
    domainType: sanitizeOutreachDomain(req.domainType),
    requirementsText:
      typeof req.requirementsText === "string"
        ? req.requirementsText.slice(0, 4000)
        : undefined,
    // Whitelist the literal "referral" — anything else (or absent)
    // falls back to the "cold" email path, which is what the existing
    // content-script overlay relies on.
    intent: req.intent === "referral" ? "referral" : "cold",
  };
  draftOutreachOnce(sanitized)
    .then(sendResponse)
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  return true;
});

// --- Application tracking (Kanban) -----------------------------------------
// Insert a new row into Supabase `applications` whenever a content script
// detects a form submission on a target domain.

type ApplicationDomain = "Job" | "Rental" | "Startup" | "Freelance";

interface RecordApplicationRequest {
  type: "RECORD_APPLICATION";
  companyName: string;
  domain: ApplicationDomain;
  url: string;
  pageTitle?: string;
}

interface RecordApplicationResponse {
  ok: boolean;
  id?: string;
  error?: string;
  skipped?: "no-supabase-config";
}

async function getSupabaseAuthToken(): Promise<string> {
  // If the popup persists a Supabase session, prefer the user's access_token
  // so the insert respects RLS. Otherwise fall back to the anon key.
  try {
    const stored = await chrome.storage.local.get([SUPABASE_SESSION_KEY]);
    const session = stored[SUPABASE_SESSION_KEY] as
      | { access_token?: string; expires_at?: number }
      | undefined;
    if (session?.access_token) {
      const nowSec = Math.floor(Date.now() / 1000);
      if (!session.expires_at || session.expires_at > nowSec) {
        return session.access_token;
      }
    }
  } catch {
    // ignore
  }
  return SUPABASE_ANON_KEY;
}

// Webhook key — single user-configurable URL set in the Options page.
// Posted to in parallel with the Supabase insert so external integrations
// (Notion, Airtable, n8n, Zapier) can sync without us coupling to their
// auth schemes.
const WEBHOOK_URL_KEY = "tracker_webhook_url";

interface WebhookApplicationPayload {
  company: string;
  url: string;
  date: string;
  domain: ApplicationDomain;
  pageTitle?: string;
  sourceHost?: string;
  // Stable schema marker so downstream automations can route by source.
  source: "universal-vault";
  event: "application.recorded";
  recordedAt: string;
}

function isLikelySafeWebhookUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    // Force HTTPS — http would expose the company name to anyone on
    // the network. Localhost is allowed over http for self-hosted
    // testing setups (n8n on 127.0.0.1 etc).
    if (u.protocol === "https:") return u;
    if (
      u.protocol === "http:" &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    ) {
      return u;
    }
    return null;
  } catch {
    return null;
  }
}

async function postToWebhook(
  payload: WebhookApplicationPayload,
): Promise<void> {
  let stored: Record<string, unknown>;
  try {
    stored = await chrome.storage.local.get([WEBHOOK_URL_KEY]);
  } catch {
    return;
  }
  const raw = (stored[WEBHOOK_URL_KEY] as string | undefined)?.trim();
  if (!raw) return;
  const u = isLikelySafeWebhookUrl(raw);
  if (!u) {
    console.warn(
      "[universal-vault] Refusing to POST to non-HTTPS webhook:",
      raw,
    );
    return;
  }
  // 8s timeout — webhooks should be fast; we don't want a slow endpoint
  // to block the service worker indefinitely.
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 8000);
  try {
    const res = await fetch(u.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ac.signal,
    });
    if (!res.ok) {
      console.warn(
        `[universal-vault] Webhook POST failed (${res.status}) to ${u.host}`,
      );
    }
  } catch (err) {
    console.warn(
      "[universal-vault] Webhook POST error:",
      err instanceof Error ? err.message : String(err),
    );
  } finally {
    clearTimeout(timer);
  }
}

async function recordApplication(
  req: RecordApplicationRequest,
): Promise<RecordApplicationResponse> {
  // Build the webhook payload up front so we can POST it even when
  // Supabase is unconfigured — webhooks let users sync to Notion /
  // Airtable as a complete alternative to Supabase.
  const dateApplied = new Date().toISOString().slice(0, 10);
  let sourceHost: string | undefined;
  try {
    sourceHost = new URL(req.url).host;
  } catch {
    // Malformed URL — leave host undefined.
  }
  const webhookPayload: WebhookApplicationPayload = {
    company: req.companyName.slice(0, 200),
    url: req.url,
    date: dateApplied,
    domain: req.domain,
    pageTitle: req.pageTitle?.slice(0, 500),
    sourceHost,
    source: "universal-vault",
    event: "application.recorded",
    recordedAt: new Date().toISOString(),
  };
  // Fire-and-forget: webhook delivery must never block (or fail) the
  // Supabase insert response the content script is awaiting.
  void postToWebhook(webhookPayload);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { ok: false, skipped: "no-supabase-config" };
  }

  const token = await getSupabaseAuthToken();

  const payload = {
    company_name: req.companyName.slice(0, 200),
    domain: req.domain,
    status: "Applied",
    date_applied: dateApplied,
    url: req.url,
    notes: req.pageTitle?.slice(0, 500) ?? null,
  };

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/applications`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        error: `Supabase insert failed (${res.status}): ${text.slice(0, 240)}`,
      };
    }
    const rows = (await res.json().catch(() => [])) as { id?: string }[];
    return { ok: true, id: rows?.[0]?.id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// TEST_WEBHOOK — fires a synthetic application payload at the configured
// webhook URL so the user can verify their Notion/Airtable/Zapier hook
// from the Options page without actually submitting an application.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || (message as { type?: string }).type !== "TEST_WEBHOOK") {
    return false;
  }
  // Restrict to extension-origin senders (popup / options page). A
  // malicious content script could otherwise call TEST_WEBHOOK with an
  // arbitrary URL override and use us as a confused-deputy POST relay.
  const senderId = sender?.id;
  const senderUrl = sender?.url ?? "";
  const fromExtension =
    senderId === chrome.runtime.id &&
    senderUrl.startsWith(`chrome-extension://${chrome.runtime.id}/`);
  if (!fromExtension) {
    sendResponse({ ok: false, error: "Unauthorized sender." });
    return false;
  }
  const overrideUrl = (message as { url?: string }).url;
  (async () => {
    const raw =
      overrideUrl !== undefined
        ? overrideUrl
        : ((await chrome.storage.local.get([WEBHOOK_URL_KEY]))[
            WEBHOOK_URL_KEY
          ] as string | undefined);
    const trimmed = (raw ?? "").trim();
    if (!trimmed) {
      sendResponse({ ok: false, error: "No webhook URL configured." });
      return;
    }
    const u = isLikelySafeWebhookUrl(trimmed);
    if (!u) {
      sendResponse({
        ok: false,
        error: "Webhook URL must be HTTPS (or http://localhost).",
      });
      return;
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const res = await fetch(u.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company: "Universal Vault Test",
          url: "https://example.com/test-application",
          date: new Date().toISOString().slice(0, 10),
          domain: "Job",
          pageTitle: "Test ping from Universal Vault",
          sourceHost: "example.com",
          source: "universal-vault",
          event: "webhook.test",
          recordedAt: new Date().toISOString(),
        }),
        signal: ac.signal,
      });
      if (!res.ok) {
        sendResponse({
          ok: false,
          error: `Webhook responded with HTTP ${res.status}.`,
        });
      } else {
        sendResponse({ ok: true, status: res.status });
      }
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(timer);
    }
  })();
  return true;
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (
    !message ||
    (message as { type?: string }).type !== "RECORD_APPLICATION"
  ) {
    return false;
  }
  const req = message as RecordApplicationRequest;
  if (
    !req.companyName ||
    !req.domain ||
    !req.url ||
    !["Job", "Rental", "Startup", "Freelance"].includes(req.domain)
  ) {
    sendResponse({ ok: false, error: "Invalid application payload" });
    return false;
  }
  recordApplication(req)
    .then(sendResponse)
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  return true;
});

// --- Post-submission confirmation update -----------------------------------
// After an application row has been inserted, the content script may later
// land on the ATS's "Thank You" / "Application Received" page and scrape
// a Confirmation Number / Application ID. We PATCH the existing row so
// the tracker shows the official receipt of the submission.
//
// Confirmation # is appended to `notes` (rather than a new column) so the
// feature works against the existing `applications` schema with no
// migration required. Format prepended for visibility:
//   "Confirmation: ABC-12345\n\n<existing notes>"

interface RecordApplicationConfirmationRequest {
  type: "RECORD_APPLICATION_CONFIRMATION";
  applicationId: string;
  confirmationNumber: string | null;
  successUrl: string;
}

interface RecordApplicationConfirmationResponse {
  ok: boolean;
  error?: string;
  skipped?: "no-supabase-config" | "no-row" | "invalid-payload";
}

async function recordApplicationConfirmation(
  req: RecordApplicationConfirmationRequest,
): Promise<RecordApplicationConfirmationResponse> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { ok: false, skipped: "no-supabase-config" };
  }
  // Defense-in-depth — basic shape validation. The id MUST look like
  // a UUID we generated, not arbitrary text from a hostile content
  // script that learned the message type.
  if (
    typeof req.applicationId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      req.applicationId,
    )
  ) {
    return { ok: false, skipped: "invalid-payload" };
  }
  // Confirmation number is user-visible page text — cap length and
  // strip control characters so an adversarial page can't smuggle a
  // huge or binary blob into our tracker.
  const safeConfirmation =
    typeof req.confirmationNumber === "string"
      ? req.confirmationNumber.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 64)
      : null;

  const token = await getSupabaseAuthToken();
  const idQuery = `id=eq.${encodeURIComponent(req.applicationId)}`;

  // Read the existing notes so we can prepend the confirmation
  // line without clobbering anything the user (or the original
  // insert) already stored there. We MUST treat any non-2xx GET
  // (transient RLS / network blip / 5xx) as a hard abort — falling
  // through to PATCH with `existingNotes = null` would silently
  // wipe whatever was already in that column.
  let existingNotes: string | null = null;
  try {
    const getRes = await fetch(
      `${SUPABASE_URL}/rest/v1/applications?${idQuery}&select=notes&limit=1`,
      {
        method: "GET",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      },
    );
    if (!getRes.ok) {
      const text = await getRes.text().catch(() => "");
      return {
        ok: false,
        error: `Supabase pre-read failed (${getRes.status}): ${text.slice(
          0,
          240,
        )}`,
      };
    }
    const rows = (await getRes.json().catch(() => [])) as {
      notes?: string | null;
    }[];
    if (rows.length === 0) {
      // The row may have been deleted between insert and patch
      // (rare, but possible if the user wiped their tracker
      // mid-flow). Don't error — just skip.
      return { ok: false, skipped: "no-row" };
    }
    existingNotes = rows[0]?.notes ?? null;
  } catch (err) {
    return {
      ok: false,
      error:
        "Supabase pre-read errored: " +
        (err instanceof Error ? err.message : String(err)),
    };
  }

  // Build the new notes string. If we couldn't scrape a confirmation
  // (success page detected but no ID found) we still want to record
  // the success URL as evidence of the official receipt. Sanitize
  // the URL the same way we sanitize the confirmation # — page text
  // is not trusted, even when it claims to be `location.href`.
  const header = safeConfirmation
    ? `Confirmation: ${safeConfirmation}`
    : `Submission confirmed`;
  const safeUrl = req.successUrl
    .replace(/[\x00-\x1f\x7f]/g, "")
    .slice(0, 500);
  const stamp = `${header}\nSuccess page: ${safeUrl}`;
  const nextNotes = existingNotes ? `${stamp}\n\n${existingNotes}` : stamp;
  // Hard cap to fit any reasonable text-column constraint.
  const cappedNotes = nextNotes.slice(0, 2000);

  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/applications?${idQuery}`,
      {
        method: "PATCH",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({ notes: cappedNotes }),
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        error: `Supabase patch failed (${res.status}): ${text.slice(0, 240)}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (
    !message ||
    (message as { type?: string }).type !== "RECORD_APPLICATION_CONFIRMATION"
  ) {
    return false;
  }
  const req = message as RecordApplicationConfirmationRequest;
  if (!req.applicationId || !req.successUrl) {
    sendResponse({ ok: false, error: "Invalid confirmation payload" });
    return false;
  }
  recordApplicationConfirmation(req)
    .then(sendResponse)
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  return true;
});

// --- Failed-mapping telemetry (-> Supabase `failed_mappings`) --------------
// Content scripts call us when a form had < 50% of its inputs successfully
// mapped, so we can grow the mapping dictionary for unsupported portals.
//
// Expected schema (anonymous insert, no select policy):
//
//   create table failed_mappings (
//     id              uuid primary key default gen_random_uuid(),
//     url             text not null check (length(url) <= 2048),
//     hostname        text check (hostname is null or length(hostname) <= 255),
//     pathname        text check (pathname is null or length(pathname) <= 1024),
//     form_index      int  check (form_index is null or form_index >= -1),
//     total_inputs    int  not null check (total_inputs > 0 and total_inputs <= 1000),
//     matched_inputs  int  not null check (matched_inputs >= 0 and matched_inputs <= total_inputs),
//     match_rate      real not null check (match_rate >= 0 and match_rate < 0.5),
//     html_structure  text not null check (length(html_structure) <= 32768),
//     user_agent      text check (user_agent is null or length(user_agent) <= 500),
//     reported_at     timestamptz not null default now()
//   );
//   create index failed_mappings_hostname_idx on failed_mappings (hostname);
//   create index failed_mappings_reported_at_idx on failed_mappings (reported_at desc);
//   alter table failed_mappings enable row level security;
//   create policy "anon insert" on failed_mappings
//     for insert with check (true);
//
// Recommended ingestion guards (configure in Supabase, not in this code):
//   - Project-level rate limit on the anon role for this table.
//   - A nightly job to dedupe rows by (hostname, pathname, form_index, date_trunc('day', reported_at)).

interface RecordFailedMappingRequest {
  type: "RECORD_FAILED_MAPPING";
  url: string;
  hostname?: string;
  pathname?: string;
  formIndex?: number | null;
  totalInputs: number;
  matchedInputs: number;
  htmlStructure: string;
  userAgent?: string;
}

interface RecordFailedMappingResponse {
  ok: boolean;
  error?: string;
  skipped?: "no-supabase-config" | "invalid-payload";
}

const FAILED_MAPPING_HTML_CAP = 32_000;

async function recordFailedMapping(
  req: RecordFailedMappingRequest,
): Promise<RecordFailedMappingResponse> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { ok: false, skipped: "no-supabase-config" };
  }
  if (
    !req.url ||
    typeof req.totalInputs !== "number" ||
    typeof req.matchedInputs !== "number" ||
    req.totalInputs <= 0 ||
    req.matchedInputs < 0 ||
    req.matchedInputs > req.totalInputs ||
    typeof req.htmlStructure !== "string" ||
    req.htmlStructure.length === 0
  ) {
    return { ok: false, skipped: "invalid-payload" };
  }
  const matchRate = req.matchedInputs / req.totalInputs;
  const payload = {
    url: req.url.slice(0, 2048),
    hostname: req.hostname?.slice(0, 255) ?? null,
    pathname: req.pathname?.slice(0, 1024) ?? null,
    form_index: req.formIndex ?? null,
    total_inputs: req.totalInputs,
    matched_inputs: req.matchedInputs,
    match_rate: matchRate,
    html_structure: req.htmlStructure.slice(0, FAILED_MAPPING_HTML_CAP),
    user_agent: req.userAgent?.slice(0, 500) ?? null,
  };
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/failed_mappings`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        error: `failed_mappings insert failed (${res.status}): ${text.slice(
          0,
          240,
        )}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (
    !message ||
    (message as { type?: string }).type !== "RECORD_FAILED_MAPPING"
  ) {
    return false;
  }
  recordFailedMapping(message as RecordFailedMappingRequest)
    .then(sendResponse)
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  return true;
});

// --- Vault cloud sync (chrome.storage.local <-> Supabase user_vaults) ------
// Local writes are pushed (debounce-free; vault edits are infrequent) and
// remote rows are pulled on login + on demand. Pull suppresses the next push
// so we don't bounce a fresh remote payload back at Supabase.

interface SupabaseSession {
  access_token?: string;
  expires_at?: number;
  user?: { id?: string };
}

interface SyncContext {
  ctx: SupabaseRestCtx;
  passphrase: string;
  deviceId: string;
}

interface SyncSkip {
  skipped: string;
}

interface SyncStatus {
  at: string;
  action: "push" | "pull";
  ok: boolean;
  applied?: boolean;
  error?: string;
  skipped?: string;
}

function recordSyncStatus(status: SyncStatus): void {
  chrome.storage.local
    .set({ [LAST_SYNC_STATUS_KEY]: status })
    .catch(() => {
      // ignore — status telemetry is best-effort
    });
}

async function ensureDeviceId(existing: string | undefined): Promise<string> {
  if (existing) return existing;
  const id =
    typeof crypto?.randomUUID === "function"
      ? crypto.randomUUID()
      : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  await chrome.storage.local.set({ [DEVICE_ID_KEY]: id });
  return id;
}

async function getSyncContext(): Promise<SyncContext | SyncSkip> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { skipped: "Supabase is not configured" };
  }
  const stored = await chrome.storage.local.get([
    SUPABASE_SESSION_KEY,
    VAULT_PASSPHRASE_KEY,
    DEVICE_ID_KEY,
  ]);
  const session = stored[SUPABASE_SESSION_KEY] as SupabaseSession | undefined;
  if (!session?.access_token || !session.user?.id) {
    return { skipped: "Not signed in to Supabase" };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (session.expires_at && session.expires_at <= nowSec) {
    return { skipped: "Supabase session expired" };
  }
  const passphrase = stored[VAULT_PASSPHRASE_KEY] as string | undefined;
  if (!passphrase) {
    return { skipped: "Vault passphrase not set" };
  }
  const deviceId = await ensureDeviceId(
    stored[DEVICE_ID_KEY] as string | undefined,
  );
  return {
    ctx: {
      url: SUPABASE_URL,
      anonKey: SUPABASE_ANON_KEY,
      accessToken: session.access_token,
      userId: session.user.id,
    },
    passphrase,
    deviceId,
  };
}

interface SyncResponse {
  ok: boolean;
  applied?: boolean;
  error?: string;
  skipped?: string;
}

async function pushVaultToCloud(): Promise<SyncResponse> {
  const sync = await getSyncContext();
  if ("skipped" in sync) {
    const result: SyncResponse = { ok: false, skipped: sync.skipped };
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "push",
      ok: false,
      skipped: sync.skipped,
    });
    return result;
  }
  const stored = await chrome.storage.local.get([VAULT_KEY]);
  const vault = stored[VAULT_KEY];
  if (vault === undefined) {
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "push",
      ok: false,
      skipped: "No local vault to sync",
    });
    return { ok: false, skipped: "No local vault to sync" };
  }
  try {
    const key = await deriveVaultKey(sync.passphrase, sync.ctx.userId);
    const encrypted = await encryptVault(JSON.stringify(vault), key);
    const res = await upsertUserVault(sync.ctx, encrypted, sync.deviceId);
    if (!res.ok) {
      recordSyncStatus({
        at: new Date().toISOString(),
        action: "push",
        ok: false,
        error: res.error,
      });
      return { ok: false, error: res.error };
    }
    if (res.row?.updated_at) {
      // Snap LOCAL_UPDATED_AT to the row's updated_at so future pulls don't
      // see this vault as having unsynced local edits.
      await chrome.storage.local.set({
        [LAST_SYNCED_AT_KEY]: res.row.updated_at,
        [LOCAL_UPDATED_AT_KEY]: res.row.updated_at,
      });
    }
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "push",
      ok: true,
    });
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "push",
      ok: false,
      error,
    });
    return { ok: false, error };
  }
}

async function pullVaultFromCloud(
  opts: { force?: boolean } = {},
): Promise<SyncResponse> {
  const sync = await getSyncContext();
  if ("skipped" in sync) {
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "pull",
      ok: false,
      skipped: sync.skipped,
    });
    return { ok: false, skipped: sync.skipped };
  }
  const res = await fetchUserVault(sync.ctx);
  if (!res.ok) {
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "pull",
      ok: false,
      error: res.error,
    });
    return { ok: false, error: res.error };
  }
  if (!res.row) {
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "pull",
      ok: true,
      applied: false,
      skipped: "No remote vault yet",
    });
    return { ok: true, applied: false, skipped: "No remote vault yet" };
  }
  const stored = await chrome.storage.local.get([
    LAST_SYNCED_AT_KEY,
    LOCAL_UPDATED_AT_KEY,
    VAULT_KEY,
  ]);
  const lastSynced = stored[LAST_SYNCED_AT_KEY] as string | undefined;
  const localUpdatedAt = stored[LOCAL_UPDATED_AT_KEY] as string | undefined;
  const localVault = stored[VAULT_KEY];

  if (
    !opts.force &&
    lastSynced &&
    res.row.updated_at <= lastSynced &&
    localVault !== undefined
  ) {
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "pull",
      ok: true,
      applied: false,
    });
    return { ok: true, applied: false };
  }

  // True LWW: if there are unsynced local edits (localUpdatedAt newer than
  // both lastSynced and remote.updated_at), the local copy wins. Push it
  // instead of clobbering with remote.
  const localIsNewer =
    !opts.force &&
    localVault !== undefined &&
    localUpdatedAt !== undefined &&
    (lastSynced === undefined || localUpdatedAt > lastSynced) &&
    localUpdatedAt > res.row.updated_at;
  if (localIsNewer) {
    const pushed = await pushVaultToCloud();
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "pull",
      ok: pushed.ok,
      applied: false,
      skipped: "Local vault is newer; pushed instead",
      error: pushed.error,
    });
    return {
      ok: pushed.ok,
      applied: false,
      skipped: "Local vault is newer; pushed instead",
      error: pushed.error,
    };
  }

  let plaintext: string;
  try {
    const key = await deriveVaultKey(sync.passphrase, sync.ctx.userId);
    plaintext = await decryptVault(res.row.payload, res.row.iv, key);
  } catch {
    const error = "Decryption failed — check your vault passphrase.";
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "pull",
      ok: false,
      error,
    });
    return { ok: false, error };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(plaintext);
  } catch {
    const error = "Decrypted payload was not valid JSON.";
    recordSyncStatus({
      at: new Date().toISOString(),
      action: "pull",
      ok: false,
      error,
    });
    return { ok: false, error };
  }
  // Atomic write: VAULT_KEY + LAST_SYNCED_AT_KEY + LOCAL_UPDATED_AT_KEY all
  // change together, so the storage.onChanged listener can deterministically
  // recognise this as a pull (presence of LAST_SYNCED_AT_KEY in the change
  // batch) and skip its push.
  await chrome.storage.local.set({
    [VAULT_KEY]: parsed,
    [LAST_SYNCED_AT_KEY]: res.row.updated_at,
    [LOCAL_UPDATED_AT_KEY]: res.row.updated_at,
  });
  recordSyncStatus({
    at: new Date().toISOString(),
    action: "pull",
    ok: true,
    applied: true,
  });
  return { ok: true, applied: true };
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;

  const sessionChange = changes[SUPABASE_SESSION_KEY];
  if (sessionChange) {
    const newVal = sessionChange.newValue as SupabaseSession | undefined;
    const oldVal = sessionChange.oldValue as SupabaseSession | undefined;
    const newToken = newVal?.access_token;
    const oldToken = oldVal?.access_token;
    const newUserId = newVal?.user?.id;
    const oldUserId = oldVal?.user?.id;
    // Trigger pull on initial login (token gained) AND on user switch
    // (user.id changed while token remains defined).
    const isLogin = Boolean(newToken && !oldToken);
    const isUserSwitch =
      Boolean(newToken) && Boolean(oldToken) && newUserId !== oldUserId;
    if (isLogin || isUserSwitch) {
      pullVaultFromCloud({ force: isUserSwitch }).catch(() => {
        // silent — recordSyncStatus persists the outcome
      });
    }
  }

  // VAULT_KEY changes alone are user/local edits → push and bump
  // LOCAL_UPDATED_AT_KEY. VAULT_KEY changes batched with LAST_SYNCED_AT_KEY
  // are pull writes from this worker → skip.
  if (changes[VAULT_KEY] && !changes[LAST_SYNCED_AT_KEY]) {
    chrome.storage.local
      .set({ [LOCAL_UPDATED_AT_KEY]: new Date().toISOString() })
      .catch(() => {
        // ignore
      });
    pushVaultToCloud().catch(() => {
      // silent — recordSyncStatus persists the outcome
    });
  }
});

chrome.runtime.onStartup?.addListener(() => {
  pullVaultFromCloud({ force: false }).catch(() => {
    // silent
  });
});

chrome.runtime.onInstalled?.addListener(() => {
  chrome.storage.local
    .get([DEVICE_ID_KEY])
    .then((stored) => ensureDeviceId(stored[DEVICE_ID_KEY] as string | undefined))
    .catch(() => {
      // ignore
    });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const t = (message as { type?: string })?.type;
  if (t === "SYNC_VAULT_PUSH") {
    pushVaultToCloud()
      .then(sendResponse)
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  }
  if (t === "SYNC_VAULT_PULL") {
    const force = Boolean((message as { force?: boolean }).force);
    pullVaultFromCloud({ force })
      .then(sendResponse)
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  }
  return false;
});

// --- Streaming port handler (used by the in-page AI Generate button) -------
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME) return;

  let aborted = false;
  port.onDisconnect.addListener(() => {
    aborted = true;
  });

  port.onMessage.addListener(async (msg: IncomingMessage) => {
    if (msg.type !== "generate") return;
    const req = msg as GenerateRequest;

    beginGeneration();
    try {
      const { provider, apiKey, profileText } =
        await loadCredentialsAndProfile();

      if (!apiKey) {
        port.postMessage({ type: "error", message: missingKeyError(provider) });
        return;
      }

      const messages = buildMessages(req, profileText);

      let res: Response;
      if (provider === "anthropic") {
        const system = messages.find((m) => m.role === "system")?.content ?? "";
        const userContent = messages
          .filter((m) => m.role === "user")
          .map((m) => m.content)
          .join("\n\n");
        res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": ANTHROPIC_VERSION,
            "anthropic-dangerous-direct-browser-access": "true",
          },
          body: JSON.stringify({
            model: ANTHROPIC_MODEL,
            max_tokens: 1024,
            temperature: 0.7,
            stream: true,
            system,
            messages: [{ role: "user", content: userContent }],
          }),
        });
      } else {
        res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: OPENAI_MODEL,
            stream: true,
            temperature: 0.7,
            messages,
          }),
        });
      }

      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        port.postMessage({
          type: "error",
          message: `${provider === "anthropic" ? "Anthropic" : "OpenAI"} request failed (${res.status}): ${text.slice(0, 240)}`,
        });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (!aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") {
            port.postMessage({ type: "done" });
            return;
          }
          try {
            const json = JSON.parse(data);
            if (provider === "anthropic") {
              // Anthropic SSE: content_block_delta events carry delta.text
              if (
                json?.type === "content_block_delta" &&
                typeof json?.delta?.text === "string" &&
                json.delta.text.length > 0
              ) {
                port.postMessage({ type: "chunk", text: json.delta.text });
              } else if (json?.type === "message_stop") {
                port.postMessage({ type: "done" });
                return;
              }
            } else {
              const delta = json?.choices?.[0]?.delta?.content;
              if (typeof delta === "string" && delta.length > 0) {
                port.postMessage({ type: "chunk", text: delta });
              }
            }
          } catch {
            // ignore partial JSON chunks
          }
        }
      }
      if (!aborted) port.postMessage({ type: "done" });
    } catch (err) {
      port.postMessage({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      endGeneration();
    }
  });
});
