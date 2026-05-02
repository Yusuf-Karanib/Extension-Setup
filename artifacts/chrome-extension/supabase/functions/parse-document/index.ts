// Supabase Edge Function: parse-document
//
// Receives extracted document text from the Universal Vault Chrome extension,
// asks an LLM to extract structured fields matching the vault schema, and
// returns them as JSON.
//
// Deploy this function to your Supabase project:
//   supabase functions deploy parse-document
//
// Note: keep JWT verification ENABLED (the default). The Chrome extension's
// supabase-js client automatically attaches your project's anon key, which
// satisfies JWT verification and prevents anonymous public abuse of your
// OpenAI key. Do NOT pass --no-verify-jwt unless you know what you're doing.
//
// Required environment variables (Supabase project secrets):
//   OPENAI_API_KEY  - your OpenAI API key
//
// Optional:
//   OPENAI_MODEL    - defaults to "gpt-4o-mini"
//
// Request body (JSON):
//   {
//     "text": "string - extracted text from the document",
//     "hint": "auto | jobs | rentals | startups | freelance",
//     "schema": { ... }  // schema description object from the client
//   }
//
// Response body (JSON):
//   {
//     "vault": { jobs?: {...}, rentals?: {...}, startups?: {...}, freelance?: {...} },
//     "detectedDomain": "jobs" | "rentals" | "startups" | "freelance"
//   }

// deno-lint-ignore-file no-explicit-any
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEFAULT_MODEL = "gpt-4o-mini";

interface RequestPayload {
  text: string;
  hint?: "auto" | "jobs" | "rentals" | "startups" | "freelance";
  schema?: Record<string, Record<string, string>>;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  let payload: RequestPayload;
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const text = (payload.text ?? "").trim();
  if (!text) {
    return json({ error: "Missing 'text' in request body" }, 400);
  }

  const apiKey = Deno.env.get("OPENAI_API_KEY");
  if (!apiKey) {
    return json(
      { error: "OPENAI_API_KEY is not configured for this Supabase project" },
      500,
    );
  }

  const model = Deno.env.get("OPENAI_MODEL") ?? DEFAULT_MODEL;
  const hint = payload.hint ?? "auto";
  const schema = payload.schema ?? {};

  const systemPrompt = buildSystemPrompt(schema, hint);
  const userPrompt = buildUserPrompt(text, hint);

  const completion = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
  });

  if (!completion.ok) {
    const errText = await completion.text();
    return json(
      { error: `LLM error (${completion.status}): ${errText.slice(0, 500)}` },
      502,
    );
  }

  const result = await completion.json();
  const content: string | undefined = result?.choices?.[0]?.message?.content;
  if (!content) {
    return json({ error: "LLM returned no content" }, 502);
  }

  let parsed: any;
  try {
    parsed = JSON.parse(content);
  } catch {
    return json({ error: "LLM returned invalid JSON" }, 502);
  }

  // Normalize: accept either { vault: {...}, detectedDomain } or a bare vault object
  let rawVault: any;
  let rawDetectedDomain: any;
  if (parsed && typeof parsed === "object" && "vault" in parsed) {
    rawVault = parsed.vault;
    rawDetectedDomain = parsed.detectedDomain;
  } else {
    rawVault = parsed;
    rawDetectedDomain = parsed?.detectedDomain;
  }

  // Strip unknown keys so the client can't be tripped up by hallucinated
  // top-level fields like "detectedDomain" leaking into the vault object.
  // Per-tab allowlists also drop hallucinated field names — if the LLM invents
  // a key like jobs.linkedin (instead of linkedinUrl), it's discarded here.
  const ALLOWED_TABS = ["jobs", "rentals", "startups", "freelance"] as const;
  const ALLOWED_FIELDS_BY_TAB: Record<(typeof ALLOWED_TABS)[number], Set<string>> = {
    jobs: new Set([
      "fullName", "email", "resumeLink", "linkedinUrl", "portfolioUrl",
      "targetSalary", "yearsExperience", "preferredLocations", "skills",
      "workAuthorization",
    ]),
    rentals: new Set([
      "fullName", "email", "phone", "annualIncome", "creditScore",
      "employmentStatus", "currentEmployer", "moveInDate", "preferredCity",
      "hasPets", "petDetails",
    ]),
    startups: new Set([
      "founderName", "email", "companyName", "oneLiner", "industry", "stage",
      "mrr", "arr", "teamSize", "pitchDeckUrl", "websiteUrl",
    ]),
    freelance: new Set([
      "fullName", "email", "primaryService", "hourlyRate",
      "weeklyAvailability", "yearsExperience", "portfolioUrl",
      "preferredProjects", "timezone",
    ]),
  };
  // Fall back to schema keys provided by the client if the LLM gets creative,
  // so the allowlist stays in sync with whatever the client sent.
  const clientSchema = payload.schema ?? {};
  const cleanVault: Record<string, Record<string, string>> = {};
  if (rawVault && typeof rawVault === "object") {
    for (const tab of ALLOWED_TABS) {
      const tabValue = rawVault[tab];
      if (!tabValue || typeof tabValue !== "object" || Array.isArray(tabValue)) {
        continue;
      }
      const allowedFields = new Set([
        ...ALLOWED_FIELDS_BY_TAB[tab],
        ...Object.keys(clientSchema[tab] ?? {}),
      ]);
      const cleanedFields: Record<string, string> = {};
      for (const [k, v] of Object.entries(tabValue)) {
        if (v === null || v === undefined) continue;
        if (!allowedFields.has(k)) continue;
        cleanedFields[k] = String(v);
      }
      if (Object.keys(cleanedFields).length > 0) {
        cleanVault[tab] = cleanedFields;
      }
    }
  }

  const detectedDomain =
    typeof rawDetectedDomain === "string" &&
    (ALLOWED_TABS as readonly string[]).includes(rawDetectedDomain)
      ? rawDetectedDomain
      : undefined;

  return json({
    vault: cleanVault,
    detectedDomain,
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
    },
  });
}

function buildSystemPrompt(
  schema: Record<string, Record<string, string>>,
  hint: string,
): string {
  return [
    "You are a document parser for the Universal Vault Chrome extension.",
    "Extract structured profile data from the user's document and return strict JSON.",
    "",
    "Output JSON shape (top-level):",
    "{",
    '  "detectedDomain": "jobs" | "rentals" | "startups" | "freelance",',
    '  "vault": {',
    '    "jobs"?: { ...fields },',
    '    "rentals"?: { ...fields },',
    '    "startups"?: { ...fields },',
    '    "freelance"?: { ...fields }',
    "  }",
    "}",
    "",
    "Rules:",
    "- All field values must be plain strings.",
    "- Omit any field you cannot infer with reasonable confidence (do not guess).",
    "- Only include the categories that are relevant to this document.",
    `- The user hint is: '${hint}'. If 'auto', detect the most likely domain.`,
    "- For currency fields (salary, MRR, ARR, income, hourly rate), use digits only (no $ or commas).",
    "- For dates use YYYY-MM-DD when possible.",
    "",
    "Field reference (use exact field names):",
    JSON.stringify(schema, null, 2),
  ].join("\n");
}

function buildUserPrompt(text: string, hint: string): string {
  return [
    `Document type hint: ${hint}`,
    "",
    "Document text:",
    "----",
    text,
    "----",
    "",
    "Return strict JSON matching the schema described in the system message.",
  ].join("\n");
}
