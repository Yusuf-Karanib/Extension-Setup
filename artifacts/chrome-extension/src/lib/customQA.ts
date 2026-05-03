export interface CustomQA {
  id: string;
  question: string;
  answer: string;
}

export const CUSTOM_QA_KEY = "custom_qa_pairs";

const STOPWORDS = new Set([
  "the", "a", "an", "is", "are", "you", "your", "of", "to", "in", "on", "for",
  "do", "does", "please", "i", "my", "with", "and", "or", "that", "this",
  "be", "will", "can", "would", "have", "has", "had", "at", "by", "from",
  "as", "it", "its", "if", "any", "all", "we", "what", "when", "how", "why",
  "should", "could", "may", "might",
]);

export function makeQAId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `qa_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Lightweight stemmer. Strips common English suffixes so "willing" /
// "willingness" and "relocate" / "relocation" / "relocations" all collapse
// to the same root. `ations?` is listed before `ate` / `tion` so the longer
// alternative wins when both could match.
function stem(word: string): string {
  let s = word;
  for (let i = 0; i < 2; i += 1) {
    const next = s.replace(/(?:ations?|tions?|ness|ings?|ate|ies|ed|e|s)$/u, "");
    if (next.length < 3 || next === s) break;
    s = next;
  }
  return s;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tokenize(s: string): string[] {
  const out: string[] = [];
  for (const raw of normalize(s).split(" ")) {
    if (raw.length < 3) continue;
    if (STOPWORDS.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

/**
 * Score how well a form `label` matches a saved Q&A `question`.
 * Range is 0..1; 1 means an exact normalized match. Returns 0 for
 * single-token questions to prevent broad labels ("Full Name") being
 * hijacked by trivial saved questions ("name").
 */
export function fuzzyMatchQuestion(label: string, question: string): number {
  const labelNorm = normalize(label);
  const questionNorm = normalize(question);
  if (!labelNorm || !questionNorm) return 0;
  if (labelNorm === questionNorm) return 1;

  // Single-token questions are too dangerous as they would otherwise match
  // many canonical fields. Require an exact normalized match (handled above)
  // for those.
  const qTokens = tokenize(question);
  if (qTokens.length < 2) return 0;

  // Word-boundary phrase containment beats partial-substring `includes` so
  // "name" inside "full name" is not flagged. Bound the regex source to
  // avoid pathological labels.
  if (questionNorm.length <= 200) {
    const phraseRe = new RegExp(`(?:^|\\s)${escapeRegex(questionNorm)}(?:\\s|$)`);
    if (phraseRe.test(labelNorm)) return 0.95;
  }

  const labelTokens = new Set(tokenize(label));
  if (labelTokens.size === 0) return 0;
  const matched = qTokens.filter((t) => labelTokens.has(t)).length;
  return matched / qTokens.length;
}

export interface QAMatchResult {
  pair: CustomQA;
  score: number;
}

export function findBestQAMatch(
  label: string,
  pairs: readonly CustomQA[],
  minScore = 0.7,
): QAMatchResult | null {
  let best: QAMatchResult | null = null;
  for (const pair of pairs) {
    if (!pair.question.trim() || !pair.answer.trim()) continue;
    const score = fuzzyMatchQuestion(label, pair.question);
    if (score >= minScore && (!best || score > best.score)) {
      best = { pair, score };
    }
  }
  return best;
}

function isValidPair(p: unknown): p is CustomQA {
  if (!p || typeof p !== "object") return false;
  const obj = p as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    typeof obj.question === "string" &&
    typeof obj.answer === "string"
  );
}

function sanitizeStoredPairs(raw: unknown): CustomQA[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isValidPair).map((p) => ({
    id: p.id,
    question: p.question,
    answer: p.answer,
  }));
}

export function loadCustomQA(): Promise<CustomQA[]> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      try {
        const raw = localStorage.getItem(CUSTOM_QA_KEY);
        resolve(sanitizeStoredPairs(raw ? JSON.parse(raw) : []));
      } catch {
        resolve([]);
      }
      return;
    }
    chrome.storage.local.get([CUSTOM_QA_KEY], (result) => {
      resolve(sanitizeStoredPairs(result[CUSTOM_QA_KEY]));
    });
  });
}

export function saveCustomQA(pairs: readonly CustomQA[]): Promise<void> {
  const cleaned = pairs.map((p) => ({
    id: p.id,
    question: p.question,
    answer: p.answer,
  }));
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      try {
        localStorage.setItem(CUSTOM_QA_KEY, JSON.stringify(cleaned));
      } catch {
        // ignore
      }
      resolve();
      return;
    }
    chrome.storage.local.set({ [CUSTOM_QA_KEY]: cleaned }, () => resolve());
  });
}

export function watchCustomQA(
  handler: (pairs: CustomQA[]) => void,
): () => void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) {
    return () => {};
  }
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if (area !== "local" || !(CUSTOM_QA_KEY in changes)) return;
    handler(sanitizeStoredPairs(changes[CUSTOM_QA_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
