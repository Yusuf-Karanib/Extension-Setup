const VAULT_KEY = "universal_vault_data";
const OPENAI_KEY_STORAGE = "openai_api_key";
const ANTHROPIC_KEY_STORAGE = "anthropic_api_key";
const PROVIDER_STORAGE = "ai_provider";
const PORT_NAME = "uv-ai-generate";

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

async function recordApplication(
  req: RecordApplicationRequest,
): Promise<RecordApplicationResponse> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { ok: false, skipped: "no-supabase-config" };
  }

  const token = await getSupabaseAuthToken();

  const payload = {
    company_name: req.companyName.slice(0, 200),
    domain: req.domain,
    status: "Applied",
    date_applied: new Date().toISOString().slice(0, 10),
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
