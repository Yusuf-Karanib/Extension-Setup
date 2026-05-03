// POST /api/process
//
// Per-row endpoint that the dispatch-submission-queue Supabase Edge
// Function calls (one HTTP request per submission_queue row). The shape
// mirrors the queue contract:
//
//   POST /api/process
//   Authorization: Bearer <MASS_SUBMIT_TOKEN>
//   Content-Type: application/json
//   {
//     "target_url": "https://example.com/apply",
//     "user_id":    "uuid-of-supabase-auth-user"
//   }
//
// Response is fire-and-forget (202): the actual Playwright navigation runs
// asynchronously while the response returns immediately so the Edge
// Function isn't blocked on the worker. Status / errors are logged via
// pino and (optionally) reported back to the caller via the meta hooks
// added later.
//
// What the worker does for each request:
//   1. Validate the URL against the SSRF blocklist (lib/security.ts).
//   2. Acquire a global concurrency slot.
//   3. Fetch the user_vaults row from Supabase via the service-role key.
//   4. Launch a stealth-equipped Playwright Chromium instance and navigate
//      to the target URL.
//
// Form filling + submission are intentionally out of scope for this initial
// cut; see lib/playwrightWorker.ts and the README follow-up for the next
// step.

import { Router, type IRouter, type Request, type Response } from "express";
import {
  acquireJobSlot,
  assertSafeTargetUrlAsync,
  isSafeTargetUrl,
  releaseJobSlot,
  requireBearer,
} from "../lib/security";
import {
  fetchVaultByUserId,
  isVaultFetchConfigured,
} from "../lib/vaultFetcher";
import { navigateFillAndSubmit } from "../lib/playwrightWorker";
import {
  markQueueCompleted,
  markQueueFailed,
  uploadFailureScreenshot,
} from "../lib/queueUpdater";

const router: IRouter = Router();

router.use("/process", requireBearer);

router.post("/process", (req: Request, res: Response): void => {
  const body = (req.body ?? {}) as {
    target_url?: unknown;
    user_id?: unknown;
    vault?: unknown;
    openai_key?: unknown;
    meta?: unknown;
  };

  const targetUrl =
    typeof body.target_url === "string" ? body.target_url.trim() : "";
  const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
  // The Edge Function forwards `meta.queue_id` so the worker can write
  // status back to the same submission_queue row that triggered it.
  // Without it we still run the browser flow (popup callers don't have a
  // queue row), we just skip the write-back.
  const queueId = ((): string | null => {
    const m = body.meta;
    if (m && typeof m === "object" && !Array.isArray(m)) {
      const q = (m as Record<string, unknown>)["queue_id"];
      if (typeof q === "string" && q.length > 0) return q;
    }
    return null;
  })();
  // Optional plaintext vault override. Until a passphrase delivery channel
  // exists, the queue path can't decrypt user_vaults rows; callers that
  // already hold plaintext (the popup, tests, future passphrase relay)
  // can pass it directly here and the filler will use it. We hard-reject
  // non-object types instead of silently coercing to null so callers get
  // immediate feedback when their payload is wrong.
  let vaultOverride: Record<string, unknown> | null = null;
  if (body.vault !== undefined && body.vault !== null) {
    if (typeof body.vault !== "object" || Array.isArray(body.vault)) {
      res.status(400).json({ error: "vault must be an object when provided." });
      return;
    }
    vaultOverride = body.vault as Record<string, unknown>;
  }
  const openaiKey =
    typeof body.openai_key === "string" && body.openai_key.length > 0
      ? body.openai_key
      : process.env["OPENAI_API_KEY"] || undefined;

  if (!targetUrl || !isSafeTargetUrl(targetUrl)) {
    res
      .status(400)
      .json({ error: "target_url must be a public http(s) URL." });
    return;
  }
  if (!userId) {
    res.status(400).json({ error: "user_id is required." });
    return;
  }
  if (!isVaultFetchConfigured()) {
    res.status(500).json({
      error:
        "Vault fetch is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the worker.",
    });
    return;
  }

  // Reply 202 immediately; the worker continues asynchronously. The Edge
  // Function logs the worker job kickoff and the row remains in
  // "processing" until a future callback marks it completed/failed.
  res.status(202).json({ accepted: true, target_url: targetUrl, user_id: userId });

  void runProcessJob(
    req,
    targetUrl,
    userId,
    vaultOverride,
    openaiKey,
    queueId,
  ).catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    req.log.error(
      { err: message, userId, targetUrl, queueId },
      "process_job_crashed",
    );
    if (queueId) {
      // Crash inside runProcessJob means we never wrote a terminal
      // status; mark the queue row failed with the bare error so the
      // user sees *something* in the popup.
      void markQueueFailed(queueId, `worker_crashed: ${message}`, null);
    }
  });
});

async function runProcessJob(
  req: Request,
  targetUrl: string,
  userId: string,
  vaultOverride: Record<string, unknown> | null,
  openaiKey: string | undefined,
  queueId: string | null,
): Promise<void> {
  await acquireJobSlot();
  try {
    // 0. Deep SSRF check. The synchronous gate in the route handler caught
    //    obvious blocklist matches; this resolves DNS and rejects any
    //    address that lives in a private/reserved range. Done inside the
    //    job slot so the result is logged with the rest of the run.
    try {
      await assertSafeTargetUrlAsync(targetUrl);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      req.log.warn(
        { userId, targetUrl, err: message, queueId },
        "process_ssrf_blocked",
      );
      if (queueId) {
        await markQueueFailed(queueId, `ssrf_blocked: ${message}`, null);
      }
      return;
    }

    // 1. Fetch vault. The payload is encrypted client-side; we log only
    //    metadata (presence + updated_at) so the ciphertext is never
    //    surfaced to logs or downstream callers without decryption.
    //    The filler uses the plaintext vault override when supplied,
    //    falling back to {} when only the encrypted row is available.
    const vaultRes = await fetchVaultByUserId(userId);
    if (!vaultRes.ok) {
      req.log.warn(
        { userId, error: vaultRes.error },
        "process_vault_fetch_failed",
      );
    } else if (!vaultRes.row) {
      req.log.warn({ userId }, "process_vault_not_found");
    } else {
      req.log.info(
        {
          userId,
          updatedAt: vaultRes.row.updated_at,
          deviceId: vaultRes.row.device_id,
          ciphertextLen: vaultRes.row.payload.length,
          hasPlaintextOverride: Boolean(vaultOverride),
        },
        "process_vault_fetched",
      );
    }

    const vaultForFiller: Record<string, unknown> = vaultOverride ?? {};

    // 2. Launch -> navigate -> fill -> submit. Stealth evasions are baked
    //    into the Chromium launch via playwright-extra. On any failure
    //    the worker captures a viewport screenshot before the context is
    //    closed; we upload it to Supabase Storage and link it from the
    //    queue row's logs so the user has something to triage from.
    const result = await navigateFillAndSubmit(targetUrl, vaultForFiller, {
      ...(openaiKey ? { openaiKey } : {}),
    });

    if (result.ok) {
      req.log.info(
        {
          userId,
          targetUrl,
          queueId,
          finalUrl: result.navigate.finalUrl,
          statusCode: result.navigate.statusCode,
          loadMs: result.navigate.loadMs,
          fieldsDetected: result.fill.fieldsDetected,
          shortFilled: result.fill.shortFilled,
          selectsFilled: result.fill.selectsFilled,
          essaysGenerated: result.fill.essaysGenerated,
          essaysFailed: result.fill.essaysFailed,
          submitted: result.submit.submitted,
          confirmation: result.submit.confirmation,
          buttonLabel: result.submit.buttonLabel,
        },
        "process_job_completed",
      );
      if (queueId) {
        const summary = `Filled ${result.fill.shortFilled + result.fill.selectsFilled + result.fill.essaysGenerated}/${result.fill.fieldsDetected} fields, submitted via "${result.submit.buttonLabel}", confirmed by ${result.submit.confirmation}.`;
        await markQueueCompleted(queueId, summary);
      }
      return;
    }

    // Failure path: upload screenshot (best effort) and write `failed`.
    let screenshotUrl: string | null = null;
    if (queueId && result.screenshot) {
      screenshotUrl = await uploadFailureScreenshot(
        result.screenshot,
        queueId,
      );
    }
    req.log.warn(
      {
        userId,
        targetUrl,
        queueId,
        stage: result.stage,
        err: result.error,
        hasScreenshot: Boolean(result.screenshot),
        screenshotUrl,
        fieldsDetected: result.fill?.fieldsDetected ?? null,
      },
      "process_job_failed",
    );
    if (queueId) {
      await markQueueFailed(
        queueId,
        `${result.stage}_failed: ${result.error}`,
        screenshotUrl,
      );
    }
  } finally {
    releaseJobSlot();
  }
}

export default router;
