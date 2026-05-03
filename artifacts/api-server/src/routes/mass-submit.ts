import { Router, type IRouter, type Request, type Response } from "express";
import {
  createJob,
  getJob,
  listJobsForVault,
  setJobStatus,
  updateUrl,
  type Job,
} from "../lib/jobStore";
import { runJobUrl } from "../lib/worker";
import {
  acquireJobSlot,
  isSafeTargetUrl,
  releaseJobSlot,
  requireBearer,
} from "../lib/security";

const router: IRouter = Router();

const MAX_URLS_PER_JOB = 20;

function isValidTargetUrl(raw: unknown): raw is string {
  return typeof raw === "string" && isSafeTargetUrl(raw);
}

router.use(["/mass-submit", "/mass-submit/:id"], requireBearer);

router.post("/mass-submit", (req: Request, res: Response): void => {
  const body = (req.body ?? {}) as {
    urls?: unknown;
    vaultId?: unknown;
    vault?: unknown;
    openaiKey?: unknown;
  };
  const vaultId = typeof body.vaultId === "string" ? body.vaultId.trim() : "";
  if (!vaultId) {
    res.status(400).json({ error: "vaultId is required." });
    return;
  }
  // `vault` is optional. The Chrome extension always sends one (the active
  // persona). Server-to-server callers (e.g. the submission_queue Edge
  // Function) may not have one — in that case the worker still navigates
  // and tags inputs, but `filledFields` will be 0. A non-object `vault` is
  // still rejected to catch malformed clients early.
  const vault: Record<string, unknown> =
    body.vault && typeof body.vault === "object" && !Array.isArray(body.vault)
      ? (body.vault as Record<string, unknown>)
      : {};
  if (body.vault !== undefined && body.vault !== null && body.vault !== vault) {
    res.status(400).json({ error: "vault must be an object when provided." });
    return;
  }
  if (!Array.isArray(body.urls)) {
    res.status(400).json({ error: "urls must be a string[]." });
    return;
  }
  const valid = (body.urls as unknown[])
    .filter(isValidTargetUrl)
    .slice(0, MAX_URLS_PER_JOB);
  if (valid.length === 0) {
    res.status(400).json({ error: "no valid http(s) URLs supplied." });
    return;
  }

  const job = createJob({ vaultId, urls: valid });
  res.status(202).json({ job });

  const openaiKey =
    typeof body.openaiKey === "string" && body.openaiKey.length > 0
      ? body.openaiKey
      : undefined;

  void runJob(job, vault, openaiKey).catch((err) => {
    req.log.error(
      { err: err instanceof Error ? err.message : String(err), jobId: job.id },
      "mass_submit_job_crashed",
    );
  });
});

router.get("/mass-submit/:id", (req: Request, res: Response): void => {
  const job = getJob(String(req.params["id"] ?? ""));
  if (!job) {
    res.status(404).json({ error: "job not found" });
    return;
  }
  res.json({ job });
});

router.get("/mass-submit", (req: Request, res: Response): void => {
  const vaultId = String(req.query["vaultId"] ?? "").trim();
  if (!vaultId) {
    res.status(400).json({ error: "vaultId query param is required." });
    return;
  }
  res.json({ jobs: listJobsForVault(vaultId) });
});

async function runJob(
  job: Job,
  vault: unknown,
  openaiKey: string | undefined,
): Promise<void> {
  await acquireJobSlot();
  try {
    await runJobInner(job, vault, openaiKey);
  } finally {
    releaseJobSlot();
  }
}

async function runJobInner(
  job: Job,
  vault: unknown,
  openaiKey: string | undefined,
): Promise<void> {
  setJobStatus(job.id, "running");
  let anyFailed = false;
  for (let i = 0; i < job.urls.length; i++) {
    const target = job.urls[i];
    if (!target) continue;
    updateUrl(job.id, i, {
      status: "running",
      startedAt: new Date().toISOString(),
    });
    try {
      const result = await runJobUrl(target.url, vault, openaiKey);
      updateUrl(job.id, i, {
        status: "succeeded",
        filledFields: result.filled,
        submitted: result.submitted,
        finishedAt: new Date().toISOString(),
      });
    } catch (err) {
      anyFailed = true;
      updateUrl(job.id, i, {
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
        finishedAt: new Date().toISOString(),
      });
    }
  }
  setJobStatus(job.id, anyFailed ? "failed" : "succeeded");
}

export default router;
