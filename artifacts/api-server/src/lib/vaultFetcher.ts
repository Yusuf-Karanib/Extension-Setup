// Server-side vault fetcher.
//
// Reads a row from public.user_vaults using the Supabase service-role key,
// which bypasses RLS. Used by routes/process.ts to look up a user's vault
// when only the user_id is available (e.g. when called from the
// dispatch-submission-queue Edge Function).
//
// Important: the vault payload is AES-GCM encrypted client-side with a
// passphrase the user knows. This worker does NOT have that passphrase, so
// it cannot decrypt the contents. We expose the row's metadata (presence,
// timestamps, device id, ciphertext length) and the raw ciphertext so a
// future caller that has the passphrase can do the decryption — but no
// plaintext field is ever returned. Until a passphrase delivery channel
// exists, downstream filling will run with an empty vault.
//
// Required env vars (set via Replit Secrets):
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY

import { logger } from "./logger";

export interface VaultRecord {
  user_id: string;
  payload: string;
  iv: string;
  device_id: string | null;
  updated_at: string;
}

export interface FetchVaultResult {
  ok: boolean;
  row?: VaultRecord | null;
  error?: string;
}

export function isVaultFetchConfigured(): boolean {
  return Boolean(
    process.env["SUPABASE_URL"] && process.env["SUPABASE_SERVICE_ROLE_KEY"],
  );
}

export async function fetchVaultByUserId(
  userId: string,
): Promise<FetchVaultResult> {
  const supabaseUrl = process.env["SUPABASE_URL"];
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!supabaseUrl || !serviceRoleKey) {
    return {
      ok: false,
      error:
        "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured for the worker.",
    };
  }
  const url = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/user_vaults?user_id=eq.${encodeURIComponent(userId)}&select=user_id,payload,iv,device_id,updated_at&limit=1`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        Accept: "application/json",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error({ err: msg, userId }, "vault_fetch_network_error");
    return { ok: false, error: `Vault fetch failed: ${msg}` };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    logger.warn(
      { status: res.status, snippet: text.slice(0, 200), userId },
      "vault_fetch_rest_error",
    );
    return {
      ok: false,
      error: `Supabase returned ${res.status} for user_vaults lookup.`,
    };
  }
  let rows: VaultRecord[];
  try {
    rows = (await res.json()) as VaultRecord[];
  } catch {
    return { ok: false, error: "Supabase returned non-JSON for user_vaults." };
  }
  return { ok: true, row: rows?.[0] ?? null };
}
