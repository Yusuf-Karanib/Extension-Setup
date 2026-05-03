// Supabase Edge Function: dispatch-submission-queue
//
// Triggered by an INSERT on public.submission_queue (see
// supabase/migrations/0001_submission_queue.sql). Forwards the work to the
// Node.js Puppeteer worker exposed by artifacts/api-server, then writes the
// result back to the queue row.
//
// Deploy:
//   supabase functions deploy dispatch-submission-queue
//
// Required Supabase project secrets (Settings -> Edge Functions -> Secrets):
//   WORKER_URL                  - base URL of the Node.js worker, e.g.
//                                 https://api.example.com (no trailing slash)
//   WORKER_TOKEN                - shared secret; must equal MASS_SUBMIT_TOKEN
//                                 on the Node.js worker
//   SUBMISSION_WEBHOOK_SECRET   - shared secret; must match the
//                                 `x-webhook-secret` header value the pg
//                                 trigger sends. Without this gate any caller
//                                 with the project's anon key can invoke this
//                                 function and weaponise WORKER_TOKEN as an
//                                 authenticated proxy to the worker.
//
// Auto-provided by Supabase (do NOT set manually):
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY  (used to update queue rows past RLS)
//
// Notes:
//   - Keep JWT verification ENABLED. The webhook-secret header is the second
//     line of defense layered on top.
//   - We re-fetch the row by id from public.submission_queue before
//     dispatching, both to confirm it exists and to refuse to dispatch a row
//     that isn't 'pending' (replay-protection).
//   - Service-role key and worker token are never echoed in responses or logs.

// deno-lint-ignore-file no-explicit-any
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

interface QueueRow {
  id: string;
  user_id: string;
  target_url: string;
  status: "pending" | "processing" | "completed" | "failed";
  domain_type: "Job" | "Rental" | "Startup" | "Freelance";
  logs: unknown;
}

interface WebhookPayload {
  type: "INSERT" | "UPDATE" | "DELETE";
  table: string;
  schema: string;
  record: QueueRow | null;
  old_record: QueueRow | null;
}

serve(async (req) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  // ---- Auth: require the shared webhook secret. -----------------------------
  // Supabase JWT verification has already gated this request with the project
  // anon key (which is public), so we add a server-only secret on top.
  const expectedSecret = Deno.env.get("SUBMISSION_WEBHOOK_SECRET");
  if (!expectedSecret) {
    // Fail closed — refuse to operate without the secret configured.
    return json(
      { error: "SUBMISSION_WEBHOOK_SECRET is not configured for this function" },
      500,
    );
  }
  const presentedSecret =
    req.headers.get("x-webhook-secret") ??
    req.headers.get("X-Webhook-Secret") ??
    "";
  if (!constantTimeEquals(presentedSecret, expectedSecret)) {
    return json({ error: "Invalid webhook secret" }, 401);
  }

  let payload: WebhookPayload;
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (payload.type !== "INSERT" || payload.table !== "submission_queue") {
    return json({ skipped: true, reason: "ignored event" }, 200);
  }
  const claimedRow = payload.record;
  if (!claimedRow || !claimedRow.id) {
    return json({ error: "Webhook record missing id" }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const workerUrl = Deno.env.get("WORKER_URL");
  const workerToken = Deno.env.get("WORKER_TOKEN");

  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Supabase env not configured" }, 500);
  }
  if (!workerUrl) {
    await markFailed(supabaseUrl, serviceRoleKey, claimedRow.id, "WORKER_URL not configured");
    return json({ error: "WORKER_URL not configured" }, 500);
  }

  // Re-fetch the row from the database. The webhook payload is treated as
  // untrusted (a forged request that gets past the secret would still fail
  // here unless the row actually exists and is pending). This also prevents
  // accidental double-dispatch if the trigger fires twice for the same row.
  const dbRow = await fetchRow(supabaseUrl, serviceRoleKey, claimedRow.id);
  if (!dbRow) {
    return json({ error: "Queue row not found" }, 404);
  }
  if (dbRow.status !== "pending") {
    return json(
      { skipped: true, reason: `row is ${dbRow.status}, not pending` },
      200,
    );
  }
  if (!dbRow.user_id || !dbRow.target_url) {
    await markFailed(supabaseUrl, serviceRoleKey, dbRow.id, "Row missing user_id or target_url");
    return json({ error: "Row missing required fields" }, 400);
  }

  // Flip pending -> processing before calling the worker.
  await patchRow(supabaseUrl, serviceRoleKey, dbRow.id, {
    status: "processing",
    logs: appendLog(dbRow.logs, "info", "Dispatched to worker"),
  });

  let workerRes: Response;
  try {
    workerRes = await fetch(`${workerUrl.replace(/\/+$/, "")}/api/mass-submit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(workerToken ? { Authorization: `Bearer ${workerToken}` } : {}),
      },
      body: JSON.stringify({
        // The worker treats `vaultId` as the dedupe / lookup key. We forward
        // an empty `vault` object — per the queue contract this function only
        // ships target_url + user_id; the worker will navigate and tag inputs
        // but won't fill anything until a vault-fetch path is added (see
        // supabase/README.md "Open follow-up").
        vaultId: dbRow.user_id,
        vault: {},
        urls: [dbRow.target_url],
        meta: {
          queue_id: dbRow.id,
          domain_type: dbRow.domain_type,
          source: "submission_queue",
        },
      }),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await markFailed(supabaseUrl, serviceRoleKey, dbRow.id, `Worker fetch failed: ${msg}`);
    return json({ error: "Worker unreachable", detail: msg }, 502);
  }

  if (!workerRes.ok) {
    const text = await workerRes.text().catch(() => "");
    await markFailed(
      supabaseUrl,
      serviceRoleKey,
      dbRow.id,
      `Worker rejected (${workerRes.status}): ${text.slice(0, 240)}`,
    );
    return json({ error: `Worker rejected (${workerRes.status})` }, 502);
  }

  let workerJob: any = null;
  try {
    workerJob = await workerRes.json();
  } catch {
    // ignore; worker may return empty body
  }
  await patchRow(supabaseUrl, serviceRoleKey, dbRow.id, {
    logs: appendLog(
      undefined,
      "info",
      `Worker accepted job ${workerJob?.job?.id ?? "(unknown id)"}`,
    ),
  });

  return json({ ok: true, worker_job_id: workerJob?.job?.id ?? null }, 200);
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

interface LogEntry {
  at: string;
  level: "info" | "warn" | "error";
  message: string;
}

function appendLog(
  prev: unknown,
  level: LogEntry["level"],
  message: string,
): LogEntry[] {
  const base: LogEntry[] = Array.isArray(prev) ? (prev as LogEntry[]) : [];
  return [...base, { at: new Date().toISOString(), level, message }];
}

async function fetchRow(
  supabaseUrl: string,
  serviceRoleKey: string,
  id: string,
): Promise<QueueRow | null> {
  const url = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/submission_queue?id=eq.${encodeURIComponent(id)}&select=*&limit=1`;
  try {
    const res = await fetch(url, {
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        Accept: "application/json",
      },
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as QueueRow[];
    return rows?.[0] ?? null;
  } catch {
    return null;
  }
}

async function patchRow(
  supabaseUrl: string,
  serviceRoleKey: string,
  id: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const url = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/submission_queue?id=eq.${encodeURIComponent(id)}`;
  await fetch(url, {
    method: "PATCH",
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(patch),
  }).catch(() => {
    // Swallow — failing to write back to the queue must not crash the
    // function; the next webhook event or operator inspection can resolve.
  });
}

async function markFailed(
  supabaseUrl: string,
  serviceRoleKey: string,
  id: string,
  reason: string,
): Promise<void> {
  await patchRow(supabaseUrl, serviceRoleKey, id, {
    status: "failed",
    logs: appendLog(undefined, "error", reason),
  });
}
