const VAULT_KEY = "universal_vault_data";
const API_KEY_STORAGE = "openai_api_key";
const PORT_NAME = "uv-ai-generate";

interface GenerateRequest {
  type: "generate";
  label: string;
  metaDescription: string;
  pageTitle: string;
  pageUrl: string;
}

type IncomingMessage = GenerateRequest | { type: string; [k: string]: unknown };

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME) return;

  let aborted = false;
  port.onDisconnect.addListener(() => {
    aborted = true;
  });

  port.onMessage.addListener(async (msg: IncomingMessage) => {
    if (msg.type !== "generate") return;
    const req = msg as GenerateRequest;

    try {
      const stored = await chrome.storage.local.get([
        API_KEY_STORAGE,
        VAULT_KEY,
      ]);
      const apiKey = stored[API_KEY_STORAGE] as string | undefined;
      const vault = stored[VAULT_KEY] as Record<string, unknown> | undefined;

      if (!apiKey) {
        port.postMessage({
          type: "error",
          message:
            "OpenAI API key not set. Save one to chrome.storage.local under \"openai_api_key\" via the extension popup.",
        });
        return;
      }

      const profileText = vault
        ? JSON.stringify(vault, null, 2)
        : "(no profile saved)";

      const system =
        "You are an assistant that drafts concise, tailored, professional responses to open-ended application questions (cover letters, 'why are you a good fit', elevator pitches, etc). Match tone to the prompt and the company context. Do not invent facts that are not in the user's profile. Output only the response text — no preamble, headings, or markdown formatting.";

      const user = [
        `Page title: ${req.pageTitle}`,
        `Page URL: ${req.pageUrl}`,
        `Page description: ${req.metaDescription || "(none provided)"}`,
        "",
        `Question / field label: ${req.label}`,
        "",
        "User profile (JSON):",
        profileText,
        "",
        "Write a tailored response. Keep it 3–6 sentences unless the question clearly demands a longer answer.",
      ].join("\n");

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
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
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
    }
  });
});
