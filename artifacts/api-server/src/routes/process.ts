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
import { navigateAndFill } from "../lib/playwrightWorker";

const router: IRouter = Router();

router.use("/process", requireBearer);

router.post("/process", (req: Request, res: Response): void => {
  const body = (req.body ?? {}) as {
    target_url?: unknown;
    user_id?: unknown;
    vault?: unknown;
    openai_key?: unknown;
  };

  const targetUrl =
    typeof body.target_url === "string" ? body.target_url.trim() : "";
  const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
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

  void runProcessJob(req, targetUrl, userId, vaultOverride, openaiKey).catch((err) => {
    req.log.error(
      {
        err: err instanceof Error ? err.message : String(err),
        userId,
        targetUrl,
      },
      "process_job_crashed",
    );
  });
});

async function runProcessJob(
  req: Request,
  targetUrl: string,
  userId: string,
  vaultOverride: Record<string, unknown> | null,
  openaiKey: string | undefined,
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
      req.log.warn(
        {
          userId,
          targetUrl,
          err: err instanceof Error ? err.message : String(err),
        },
        "process_ssrf_blocked",
      );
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

    // 2. Launch, navigate, and fill. Stealth evasions are baked into the
    //    launched Chromium via playwright-extra's plugin registration.
    //    The filler uses locator.fill() / locator.selectOption() and
    //    pauses on essay textareas to call OpenAI when a key is present.
    const result = await navigateAndFill(targetUrl, vaultForFiller, {
      ...(openaiKey ? { openaiKey } : {}),
    });
    req.log.info(
      {
        userId,
        targetUrl,
        finalUrl: result.finalUrl,
        statusCode: result.statusCode,
        loadMs: result.loadMs,
        fieldsDetected: result.fill.fieldsDetected,
        shortFilled: result.fill.shortFilled,
        selectsFilled: result.fill.selectsFilled,
        essaysGenerated: result.fill.essaysGenerated,
        essaysFailed: result.fill.essaysFailed,
      },
      "process_job_completed",
    );
  } finally {
    releaseJobSlot();
  }
}

export default router;
