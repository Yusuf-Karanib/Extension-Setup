import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as
  | string
  | undefined;

export const isSupabaseConfigured = Boolean(
  SUPABASE_URL && SUPABASE_ANON_KEY,
);

export type ApplicationStatus =
  | "Draft"
  | "Applied"
  | "Interview/Negotiation"
  | "Rejected";

export type ApplicationDomain = "Job" | "Rental" | "Startup" | "Freelance";

export interface ApplicationRow {
  id: string;
  company_name: string;
  domain: ApplicationDomain;
  status: ApplicationStatus;
  date_applied: string | null;
  notes?: string | null;
  url?: string | null;
  created_at?: string | null;
}

export interface FailedMappingRow {
  id: string;
  url: string;
  hostname: string | null;
  pathname: string | null;
  form_index: number | null;
  total_inputs: number;
  matched_inputs: number;
  match_rate: number;
  html_structure: string;
  user_agent: string | null;
  reported_at: string;
}

export interface UserVaultRow {
  user_id: string;
  payload: string;
  iv: string;
  device_id: string | null;
  updated_at: string;
}

export type SubmissionQueueStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed";

export type SubmissionQueueDomain =
  | "Job"
  | "Rental"
  | "Startup"
  | "Freelance";

export interface SubmissionQueueLogEntry {
  at: string;
  level: "info" | "warn" | "error";
  message: string;
}

export interface SubmissionQueueRow {
  id: string;
  user_id: string;
  target_url: string;
  status: SubmissionQueueStatus;
  domain_type: SubmissionQueueDomain;
  logs: SubmissionQueueLogEntry[];
  created_at: string;
  updated_at: string;
}

export type Database = {
  public: {
    Tables: {
      applications: {
        Row: ApplicationRow;
        Insert: Omit<ApplicationRow, "id" | "created_at"> & {
          id?: string;
          created_at?: string | null;
        };
        Update: Partial<ApplicationRow>;
      };
      user_vaults: {
        Row: UserVaultRow;
        Insert: Omit<UserVaultRow, "updated_at"> & { updated_at?: string };
        Update: Partial<UserVaultRow>;
      };
      failed_mappings: {
        Row: FailedMappingRow;
        Insert: Omit<FailedMappingRow, "id" | "reported_at"> & {
          id?: string;
          reported_at?: string;
        };
        Update: Partial<FailedMappingRow>;
      };
      submission_queue: {
        Row: SubmissionQueueRow;
        Insert: {
          id?: string;
          user_id: string;
          target_url: string;
          status?: SubmissionQueueStatus;
          domain_type: SubmissionQueueDomain;
          logs?: SubmissionQueueLogEntry[];
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<SubmissionQueueRow>;
      };
    };
    // postgrest-js v12 requires these to be present (even when empty)
    // for the typed `.insert()` overloads to resolve. Without them the
    // Insert payload type collapses to `never`.
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

let client: SupabaseClient<Database> | null = null;

export function getSupabaseClient(): SupabaseClient<Database> | null {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    client = createClient<Database>(SUPABASE_URL!, SUPABASE_ANON_KEY!, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return client;
}

export const supabase = getSupabaseClient();

// Per-session client used for inserts and Realtime subscriptions on tables
// that are gated by RLS (`auth.uid() = user_id`). The shared `supabase`
// client above is configured with `persistSession: false` and never holds
// a JWT, so any RLS-protected operation must use a client built here.
//
// Returns null when Supabase is unconfigured. The caller is responsible
// for cleanup (`client.removeAllChannels()` + `client.realtime.disconnect()`)
// when the session ends. We deliberately do NOT cache by token: a stale
// cached client would keep a closed websocket open after sign-out.
export function getAuthedSupabaseClient(
  accessToken: string,
): SupabaseClient<Database> | null {
  if (!isSupabaseConfigured) return null;
  const c = createClient<Database>(SUPABASE_URL!, SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
  // Realtime channels run over a separate websocket and need the JWT
  // pushed in explicitly so postgres_changes filtered by user_id won't
  // be rejected by RLS.
  c.realtime.setAuth(accessToken);
  return c;
}

// ---------------------------------------------------------------------------
// Vault sync: AES-GCM payload + REST helpers usable from the service worker.
// The Postgres table is expected to be:
//
//   create table user_vaults (
//     user_id    uuid primary key references auth.users(id) on delete cascade,
//     payload    text not null,
//     iv         text not null,
//     device_id  text,
//     updated_at timestamptz not null default now()
//   );
//   alter table user_vaults enable row level security;
//   create policy "self select" on user_vaults
//     for select using (auth.uid() = user_id);
//   create policy "self upsert" on user_vaults
//     for insert with check (auth.uid() = user_id);
//   create policy "self update" on user_vaults
//     for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
// ---------------------------------------------------------------------------

export interface SupabaseRestCtx {
  url: string;
  anonKey: string;
  accessToken: string;
  userId: string;
}

const PBKDF2_ITERATIONS = 200_000;

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function deriveVaultKey(
  passphrase: string,
  salt: string,
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    { name: "PBKDF2" },
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode(`uv-vault:${salt}`),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptVault(
  plaintext: string,
  key: CryptoKey,
): Promise<{ payload: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(plaintext),
    ),
  );
  return { payload: bytesToBase64(ciphertext), iv: bytesToBase64(iv) };
}

export async function decryptVault(
  payloadB64: string,
  ivB64: string,
  key: CryptoKey,
): Promise<string> {
  const ct = base64ToBytes(payloadB64);
  const iv = base64ToBytes(ivB64);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    ct as BufferSource,
  );
  return new TextDecoder().decode(pt);
}

export interface UpsertResult {
  ok: boolean;
  row?: UserVaultRow;
  error?: string;
}

export async function upsertUserVault(
  ctx: SupabaseRestCtx,
  encrypted: { payload: string; iv: string },
  deviceId: string | null,
): Promise<UpsertResult> {
  const url = `${ctx.url}/rest/v1/user_vaults?on_conflict=user_id`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        apikey: ctx.anonKey,
        Authorization: `Bearer ${ctx.accessToken}`,
        "Content-Type": "application/json",
        Prefer: "return=representation,resolution=merge-duplicates",
      },
      body: JSON.stringify({
        user_id: ctx.userId,
        payload: encrypted.payload,
        iv: encrypted.iv,
        device_id: deviceId,
        updated_at: new Date().toISOString(),
      }),
    });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      error: `user_vaults upsert failed (${res.status}): ${text.slice(0, 240)}`,
    };
  }
  const rows = (await res.json().catch(() => [])) as UserVaultRow[];
  return { ok: true, row: rows?.[0] };
}

export interface FetchVaultResult {
  ok: boolean;
  row?: UserVaultRow | null;
  error?: string;
}

export async function fetchUserVault(
  ctx: SupabaseRestCtx,
): Promise<FetchVaultResult> {
  const url = `${ctx.url}/rest/v1/user_vaults?user_id=eq.${encodeURIComponent(
    ctx.userId,
  )}&select=*&limit=1`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: {
        apikey: ctx.anonKey,
        Authorization: `Bearer ${ctx.accessToken}`,
        Accept: "application/json",
      },
    });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      error: `user_vaults fetch failed (${res.status}): ${text.slice(0, 240)}`,
    };
  }
  const rows = (await res.json().catch(() => [])) as UserVaultRow[];
  return { ok: true, row: rows?.[0] ?? null };
}
