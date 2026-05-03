const VAULT_KEY = "universal_vault_data";
const API_KEY_STORAGE = "openai_api_key";
const PORT_NAME = "uv-ai-generate";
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
  apiKey?: string;
  profileText: string;
}> {
  const stored = await chrome.storage.local.get([API_KEY_STORAGE, VAULT_KEY]);
  const apiKey = stored[API_KEY_STORAGE] as string | undefined;
  const vault = stored[VAULT_KEY] as Record<string, unknown> | undefined;
  const profileText = vault
    ? JSON.stringify(vault, null, 2)
    : "(no profile saved)";
  return { apiKey, profileText };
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

async function generateAnswerOnce(
  input: PromptInput,
): Promise<GenerateAnswerResponse> {
  beginGeneration();
  try {
    const { apiKey, profileText } = await loadCredentialsAndProfile();
    if (!apiKey) {
      return {
        ok: false,
        error:
          'OpenAI API key not set. Save one to chrome.storage.local under "openai_api_key" via the extension popup.',
      };
    }

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.7,
        messages: buildMessages(input, profileText),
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
    if (!text) {
      return { ok: false, error: "OpenAI returned an empty response." };
    }
    return { ok: true, text };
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
      const { apiKey, profileText } = await loadCredentialsAndProfile();

      if (!apiKey) {
        port.postMessage({
          type: "error",
          message:
            'OpenAI API key not set. Save one to chrome.storage.local under "openai_api_key" via the extension popup.',
        });
        return;
      }

      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          stream: true,
          temperature: 0.7,
          messages: buildMessages(req, profileText),
        }),
      });

      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        port.postMessage({
          type: "error",
          message: `OpenAI request failed (${res.status}): ${text.slice(0, 240)}`,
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
            const delta = json?.choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta.length > 0) {
              port.postMessage({ type: "chunk", text: delta });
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
