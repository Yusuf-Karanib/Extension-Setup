// Read the Supabase session that the popup/background pipeline stores in
// chrome.storage.local. The dashboard renders both inside the extension
// (where chrome.* is defined) and in a regular web preview (where it
// isn't), so all access is feature-detected and resolves to null on a
// non-extension page rather than throwing.
//
// The session schema mirrors what background.ts writes:
//   { access_token: string, expires_at: number (unix sec), user: { id: string } }

const SUPABASE_SESSION_KEY = "supabase_session";

export interface ExtensionSession {
  userId: string;
  accessToken: string;
  // Unix milliseconds when the JWT expires. null when the popup didn't
  // record an expiry (older clients). Consumers should treat a null
  // expiry as "trust the token until storage tells us otherwise".
  expiresAtMs: number | null;
}

interface StoredSession {
  access_token?: unknown;
  expires_at?: unknown;
  user?: { id?: unknown } | null;
}

function hasChromeStorage(): boolean {
  try {
    return (
      typeof chrome !== "undefined" &&
      Boolean(chrome?.storage?.local?.get)
    );
  } catch {
    return false;
  }
}

function parse(raw: unknown): ExtensionSession | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as StoredSession;
  const accessToken = typeof s.access_token === "string" ? s.access_token : "";
  const userId =
    s.user && typeof s.user === "object" && typeof s.user.id === "string"
      ? s.user.id
      : "";
  if (!accessToken || !userId) return null;
  // Reject already-expired tokens so we don't hand the dashboard a JWT
  // that Postgres will refuse on the first insert. expires_at is in unix
  // seconds.
  const expiresAtMs =
    typeof s.expires_at === "number" ? s.expires_at * 1000 : null;
  if (expiresAtMs !== null && expiresAtMs < Date.now()) {
    return null;
  }
  return { userId, accessToken, expiresAtMs };
}

export async function loadExtensionSession(): Promise<ExtensionSession | null> {
  if (!hasChromeStorage()) return null;
  try {
    const stored = await chrome.storage.local.get([SUPABASE_SESSION_KEY]);
    return parse(stored[SUPABASE_SESSION_KEY]);
  } catch {
    return null;
  }
}

// Subscribe to session changes (login/logout/refresh from the popup) so
// the dashboard can re-mount the authed client without a manual reload.
// Returns an unsubscribe function. No-op when chrome.storage isn't
// available.
export function watchExtensionSession(
  cb: (session: ExtensionSession | null) => void,
): () => void {
  if (!hasChromeStorage() || !chrome.storage?.onChanged?.addListener) {
    return () => {};
  }
  const listener = (
    changes: { [key: string]: chrome.storage.StorageChange },
    area: string,
  ) => {
    if (area !== "local" || !(SUPABASE_SESSION_KEY in changes)) return;
    cb(parse(changes[SUPABASE_SESSION_KEY]?.newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
