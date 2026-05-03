// Submission-queue write-back helpers.
//
// /api/process owns the lifecycle for one submission_queue row:
//   pending  -> processing  (set by the Edge Function on dispatch)
//   processing -> completed (set here on success)
//   processing -> failed    (set here on any caught error)
//
// On failure we also try to capture a Playwright screenshot, upload it to
// a Supabase Storage bucket, and link the resulting URL in the row's logs
// so the user has something to look at when they triage from the popup.
//
// All writes use the service-role key directly against PostgREST, mirroring
// the pattern used by the dispatch-submission-queue Edge Function. We
// deliberately swallow write failures (`logger.warn` and continue) — the
// browser run already happened, and crashing the worker because we can't
// update a logs row would be the wrong tradeoff.

import { logger } from "./logger";

export interface LogEntry {
  at: string;
  level: "info" | "warn" | "error";
  message: string;
}

interface SupabaseEnv {
  url: string;
  serviceRoleKey: string;
}

function readEnv(): SupabaseEnv | null {
  const url = process.env["SUPABASE_URL"];
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !serviceRoleKey) return null;
  return { url: url.replace(/\/+$/, ""), serviceRoleKey };
}

// Read existing logs first, then overwrite with the appended array. A
// PostgREST PATCH replaces the full column value, so we have to merge
// client-side. There is a tiny race window if two writers update the same
// row concurrently (last writer wins); /api/process is the only writer
// after dispatch so this is acceptable.
async function appendLogsToRow(
  env: SupabaseEnv,
  queueId: string,
  entries: LogEntry[],
): Promise<LogEntry[]> {
  let existing: LogEntry[] = [];
  try {
    const r = await fetch(
      `${env.url}/rest/v1/submission_queue?id=eq.${encodeURIComponent(queueId)}&select=logs&limit=1`,
      {
        headers: {
          apikey: env.serviceRoleKey,
          Authorization: `Bearer ${env.serviceRoleKey}`,
          Accept: "application/json",
        },
      },
    );
    if (r.ok) {
      const rows = (await r.json()) as { logs?: unknown }[];
      const raw = rows?.[0]?.logs;
      if (Array.isArray(raw)) existing = raw as LogEntry[];
    }
  } catch {
    // fall through with empty existing
  }
  return [...existing, ...entries];
}

async function patchRow(
  env: SupabaseEnv,
  queueId: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  try {
    const res = await fetch(
      `${env.url}/rest/v1/submission_queue?id=eq.${encodeURIComponent(queueId)}`,
      {
        method: "PATCH",
        headers: {
          apikey: env.serviceRoleKey,
          Authorization: `Bearer ${env.serviceRoleKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify(patch),
      },
    );
    if (!res.ok) {
      const snippet = await res.text().catch(() => "");
      logger.warn(
        { status: res.status, snippet: snippet.slice(0, 200), queueId },
        "queue_patch_failed",
      );
      return false;
    }
    return true;
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), queueId },
      "queue_patch_error",
    );
    return false;
  }
}

export async function markQueueCompleted(
  queueId: string,
  message: string,
): Promise<void> {
  const env = readEnv();
  if (!env) return;
  const logs = await appendLogsToRow(env, queueId, [
    { at: new Date().toISOString(), level: "info", message },
  ]);
  await patchRow(env, queueId, { status: "completed", logs });
}

export async function markQueueFailed(
  queueId: string,
  reason: string,
  screenshotUrl: string | null,
): Promise<void> {
  const env = readEnv();
  if (!env) return;
  const entries: LogEntry[] = [
    { at: new Date().toISOString(), level: "error", message: reason },
  ];
  if (screenshotUrl) {
    entries.push({
      at: new Date().toISOString(),
      level: "info",
      message: `failure_screenshot=${screenshotUrl}`,
    });
  }
  const logs = await appendLogsToRow(env, queueId, entries);
  await patchRow(env, queueId, { status: "failed", logs });
}

// Upload a PNG buffer to Supabase Storage. Returns a public-bucket URL
// hint, or null when storage isn't configured / the upload failed. The
// bucket must exist; create it once via the Supabase dashboard
// (default name: `submission-failures`, public read recommended only if
// the screenshots are not sensitive — otherwise leave it private and
// generate signed URLs on demand from the popup).
export async function uploadFailureScreenshot(
  png: Buffer,
  queueId: string,
): Promise<string | null> {
  const env = readEnv();
  if (!env) return null;
  const bucket =
    process.env["SUBMISSION_FAILURE_BUCKET"] || "submission-failures";
  const objectPath = `${queueId}/${Date.now()}.png`;
  const url = `${env.url}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        apikey: env.serviceRoleKey,
        Authorization: `Bearer ${env.serviceRoleKey}`,
        "Content-Type": "image/png",
        "x-upsert": "true",
        "Cache-Control": "private, max-age=0",
      },
      // node fetch accepts Buffer directly via BodyInit (Uint8Array view)
      body: new Uint8Array(png),
    });
    if (!res.ok) {
      const snippet = await res.text().catch(() => "");
      logger.warn(
        {
          status: res.status,
          bucket,
          objectPath,
          snippet: snippet.slice(0, 200),
        },
        "screenshot_upload_failed",
      );
      return null;
    }
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), bucket, objectPath },
      "screenshot_upload_error",
    );
    return null;
  }
  // Public URL hint. If the bucket is private, this URL will 401 in a
  // browser — the popup is responsible for asking Supabase for a signed
  // URL using `objectPath` extracted from the logs entry.
  return `${env.url}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectPath}`;
}
