/**
 * Post-submission detection.
 *
 * Most ATS platforms (Workday, Lever, Greenhouse, iCIMS, SmartRecruiters,
 * Taleo) redirect the user to a unique "Thank You" / "Application
 * Received" / "Confirmation" page after a successful submit. The content
 * script picks that up and scrapes a stable Application ID / Confirmation
 * Number to attach to the row we already inserted into Supabase.
 *
 * This module is intentionally pure (no DOM mutation, no chrome.* calls)
 * so we can unit-test it in isolation. The content script wires it into
 * the page lifecycle.
 */

/**
 * URL path / query / hash fragments that strongly indicate a success
 * landing page. Matched case-insensitively against the entire URL.
 *
 * Word boundaries are critical: bare "success" appears in plenty of
 * unrelated marketing URLs. We anchor on path-segment-style matches
 * (`/thank-you`, `?status=submitted`, etc.) to keep the false-positive
 * rate low.
 */
const URL_SUCCESS_PATTERNS: RegExp[] = [
  /[/=]thank[-_]?you\b/i,
  /[/=]thanks\b/i,
  /[/=]confirmation\b/i,
  /[/=]applied\b/i,
  /[/=]submitted\b/i,
  /[/=]submit[-_]?success\b/i,
  /[/=]application[-_]?(received|complete|submitted|confirmation)\b/i,
  // Workday's success page uses a stable path component.
  /\/applications\/?\?.*success/i,
];

/**
 * Page-text patterns that indicate a successful submission. Matched
 * case-insensitively against a truncated body sample. We require ONE
 * of these in addition to the URL match (or just text on its own when
 * the URL is generic) — text alone is allowed because some ATSes
 * (e.g. Lever) keep the user on the same URL and only swap the DOM.
 */
const TEXT_SUCCESS_PATTERNS: RegExp[] = [
  /\bthank\s+you\s+for\s+(?:applying|your\s+application|your\s+interest|your\s+submission)\b/i,
  /\bapplication\s+(?:has\s+been\s+)?(?:received|submitted|complete[d]?|sent)\b/i,
  /\bwe(?:'ve|\s+have)\s+received\s+your\s+application\b/i,
  /\byour\s+application\s+(?:has\s+been\s+)?(?:received|submitted)\b/i,
  /\bsubmission\s+(?:was\s+)?successful\b/i,
  /\bsuccessfully\s+submitted\b/i,
];

export interface SuccessSignal {
  /** True when the URL by itself looks like a success landing. */
  urlMatch: boolean;
  /** True when the page text contains a success phrase. */
  textMatch: boolean;
  /** Combined: at least one strong signal. We require either a
   *  page-text confirmation phrase OR an unambiguous ATS URL
   *  pattern (thank-you / confirmation / application-received).
   *  Bare "/success" / "/complete" alone are no longer accepted —
   *  too many unrelated SPA routes share those tokens. */
  isSuccess: boolean;
}

export function detectSuccessState(
  url: string,
  bodyText: string,
): SuccessSignal {
  const urlMatch = URL_SUCCESS_PATTERNS.some((re) => re.test(url));
  // Cap the haystack to keep regex cost bounded on huge SPA pages.
  const sample = bodyText.slice(0, 8000);
  const textMatch = TEXT_SUCCESS_PATTERNS.some((re) => re.test(sample));
  return { urlMatch, textMatch, isSuccess: urlMatch || textMatch };
}

/**
 * Scrape a Confirmation Number / Application ID from the page text.
 * Tries strongest-signal patterns first (explicit "Application ID:"
 * label) then falls back to weaker ones (any 6+ char alphanumeric
 * token next to "confirmation"/"reference").
 *
 * Returns the raw scraped string (trimmed, capped at 64 chars) or
 * undefined if nothing trustworthy was found. We deliberately err on
 * the side of NOT extracting — a wrong ID is worse than no ID.
 */
export function extractConfirmationNumber(
  bodyText: string,
): string | undefined {
  const sample = bodyText.slice(0, 8000);
  // Strong: explicit label followed by an ID-shaped token.
  // ID shape: at least 4 chars, alphanumeric + dash/underscore/slash.
  const strong =
    /\b(?:application|confirmation|reference|tracking|submission|requisition|req|job)\s*(?:id|number|no\.?|#|code)\s*[:#]?\s*([A-Z0-9][A-Z0-9_\-/]{3,63})\b/i;
  const strongMatch = strong.exec(sample);
  if (strongMatch && strongMatch[1]) {
    return cleanId(strongMatch[1]);
  }
  // Strong: standalone "Confirmation #ABC-12345" / "Ref# ABC123".
  const hashed =
    /\b(?:application|confirmation|reference|tracking|submission|requisition|req|job)\s*#\s*([A-Z0-9][A-Z0-9_\-/]{3,63})\b/i;
  const hashedMatch = hashed.exec(sample);
  if (hashedMatch && hashedMatch[1]) {
    return cleanId(hashedMatch[1]);
  }
  // Weak fallback: a "your application has been received" phrase
  // followed within 200 chars by an ID-shaped token. Looser, but
  // gated on the success phrase being nearby.
  const weak =
    /(?:application|submission)\s+(?:received|submitted|complete[d]?)[\s\S]{0,200}?\b([A-Z]{1,4}[-_]?\d{4,12}|[A-Z0-9]{8,24})\b/i;
  const weakMatch = weak.exec(sample);
  if (weakMatch && weakMatch[1]) {
    return cleanId(weakMatch[1]);
  }
  return undefined;
}

function cleanId(raw: string): string | undefined {
  const trimmed = raw.trim().replace(/[.,;:)]+$/, "");
  if (trimmed.length < 4 || trimmed.length > 64) return undefined;
  // Reject pure-numeric tokens shorter than 5 digits — those are
  // almost always page numbers, dates, or other false positives.
  if (/^\d{1,4}$/.test(trimmed)) return undefined;
  // Reject obvious English words even when length permits.
  if (/^(?:thank|received|application|submitted|complete|success)$/i.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/**
 * Storage shape for a pending confirmation lookup, persisted in
 * sessionStorage per-origin between the original submission and the
 * thank-you page load. Keyed by origin so multi-tab flows on the
 * same ATS don't collide across origins.
 */
export interface PendingConfirmation {
  applicationId: string;
  /** Epoch ms when the original submission was recorded. Used to
   *  expire stale entries (user closed the success tab, came back
   *  hours later — we don't want to retroactively patch). */
  recordedAt: number;
  /** Origin host of the submission, captured for diagnostic logs. */
  host: string;
}

export const PENDING_TTL_MS = 30 * 60 * 1000; // 30 minutes

export function pendingKey(origin: string): string {
  return `uv:pendingConfirmation:${origin}`;
}

export function confirmedKey(applicationId: string): string {
  return `uv:confirmed:${applicationId}`;
}
