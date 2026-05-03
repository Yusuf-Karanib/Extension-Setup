// Maps DOM form fields to vault values. Two strategies:
//   1. heuristicMap — keyword/regex match on (name|id|aria-label|placeholder|label).
//      Always available, no network calls, no API keys required.
//   2. aiMap — single OpenAI call returning a {selector: value} JSON object.
//      Only attempted when the caller passes a key. Failures fall back to (1).

export interface FormFieldDescriptor {
  selector: string;
  type?: string;
  name?: string;
  id?: string;
  ariaLabel?: string;
  placeholder?: string;
  label?: string;
}

const PATTERNS: { keys: string[]; regex: RegExp }[] = [
  { keys: ["fullName", "name"], regex: /(full[\s_-]*name|^name$|your[\s_-]*name)/i },
  { keys: ["firstName"], regex: /first[\s_-]*name|given[\s_-]*name/i },
  { keys: ["lastName"], regex: /last[\s_-]*name|surname|family[\s_-]*name/i },
  { keys: ["email", "emailAddress"], regex: /e[\s_-]*mail/i },
  { keys: ["phone", "phoneNumber"], regex: /(phone|mobile|cell|tel(?!egram))/i },
  { keys: ["linkedin", "linkedinUrl", "linkedInUrl"], regex: /linked[\s_-]*in/i },
  { keys: ["github", "githubUrl"], regex: /github/i },
  { keys: ["portfolio", "portfolioUrl", "website", "websiteUrl"], regex: /(portfolio|website|personal[\s_-]*site|url(?!.*linkedin)(?!.*github))/i },
  { keys: ["currentCity", "city"], regex: /(^city$|current[\s_-]*city|town)/i },
  { keys: ["currentState", "state", "region"], regex: /(^state$|province|region)/i },
  { keys: ["country"], regex: /country/i },
  { keys: ["zip", "zipCode", "postalCode"], regex: /(zip|postal)/i },
  { keys: ["address", "currentAddress", "streetAddress"], regex: /(address|street)/i },
  { keys: ["currentTitle", "jobTitle", "title"], regex: /(current[\s_-]*title|job[\s_-]*title|^position$)/i },
  { keys: ["currentCompany", "company", "employer"], regex: /(current[\s_-]*company|employer|^company$)/i },
  { keys: ["yearsExperience", "experience"], regex: /(years?\s*of\s*experience|yoe|experience)/i },
  { keys: ["desiredSalary", "salaryExpectation", "salary"], regex: /(salary|compensation|expected[\s_-]*pay)/i },
  { keys: ["desiredRent", "budget", "monthlyBudget"], regex: /(rent|budget)/i },
  { keys: ["moveInDate"], regex: /(move[\s_-]*in|start[\s_-]*date)/i },
  { keys: ["companyName", "startupName"], regex: /(company[\s_-]*name|startup[\s_-]*name|business[\s_-]*name)/i },
  { keys: ["pitch", "elevatorPitch", "summary"], regex: /(pitch|summary|about|tell[\s_-]*us)/i },
  { keys: ["traction", "metrics"], regex: /(traction|metric|kpi)/i },
  { keys: ["fundingAsk", "raiseAmount"], regex: /(raise|funding[\s_-]*ask|amount[\s_-]*raising)/i },
  { keys: ["hourlyRate", "rate"], regex: /(hourly[\s_-]*rate|rate(?!.*type))/i },
  { keys: ["specialty", "skills"], regex: /(specialt|skill)/i },
];

export function flattenVault(vault: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!vault || typeof vault !== "object") return out;
  const v = vault as Record<string, unknown>;
  for (const tab of ["jobs", "rentals", "startups", "freelance"]) {
    const sub = v[tab];
    if (!sub || typeof sub !== "object") continue;
    for (const [k, val] of Object.entries(sub as Record<string, unknown>)) {
      if (typeof val === "string" && val.trim()) {
        // First non-empty value wins across tabs (jobs first by tab order).
        if (!(k in out)) out[k] = val;
      }
    }
  }
  return out;
}

function fieldText(f: FormFieldDescriptor): string {
  return [f.name, f.id, f.ariaLabel, f.placeholder, f.label]
    .filter(Boolean)
    .join(" ");
}

export function heuristicMap(
  fields: FormFieldDescriptor[],
  flat: Record<string, string>,
): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>(); // don't reuse the same vault key for many fields
  for (const f of fields) {
    const text = fieldText(f);
    if (!text) continue;
    for (const p of PATTERNS) {
      if (!p.regex.test(text)) continue;
      const key = p.keys.find((k) => flat[k] && !used.has(k));
      if (key) {
        out.set(f.selector, flat[key]!);
        used.add(key);
        break;
      }
      // If all matching keys are used, still try to fill with the first
      // available value (shared values like email may appear twice).
      const fallbackKey = p.keys.find((k) => flat[k]);
      if (fallbackKey) {
        out.set(f.selector, flat[fallbackKey]!);
        break;
      }
    }
  }
  return out;
}

export async function aiMap(
  fields: FormFieldDescriptor[],
  flat: Record<string, string>,
  openaiKey: string,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const prompt = [
    "You are filling a web form on behalf of a user.",
    "Given a list of form fields and a flat key/value vault, return a JSON object mapping each field's selector to the value that should be typed.",
    'Format: {"<selector>": "<value>"}.',
    "Skip fields you are not confident about. Skip captchas, password fields, SSN/tax IDs, and anything that looks like a duplicate of itself.",
    "If a field has no good match, omit it.",
    "",
    "FIELDS:",
    JSON.stringify(fields),
    "",
    "VAULT:",
    JSON.stringify(flat),
  ].join("\n");

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openaiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      temperature: 0,
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`OpenAI responded with HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const text = data.choices?.[0]?.message?.content ?? "{}";
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return new Map();
  }
  const out = new Map<string, string>();
  if (parsed && typeof parsed === "object") {
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.length > 0 && v.length < 5000) {
        out.set(k, v);
      }
    }
  }
  return out;
}
