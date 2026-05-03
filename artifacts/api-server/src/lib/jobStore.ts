// In-memory job store for the Mass Submit worker. Production should
// swap this for a real queue (Redis, BullMQ, Postgres) — restarts wipe
// state today. Capped at MAX_JOBS so a runaway client can't OOM us.

export type JobStatus = "queued" | "running" | "succeeded" | "failed";

export interface JobUrlResult {
  url: string;
  status: JobStatus;
  filledFields?: number;
  submitted?: boolean;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface Job {
  id: string;
  vaultId: string;
  createdAt: string;
  status: JobStatus;
  urls: JobUrlResult[];
}

const MAX_JOBS = 200;
const jobs = new Map<string, Job>();

function pruneIfNeeded(): void {
  if (jobs.size <= MAX_JOBS) return;
  // Drop oldest finished jobs first.
  const ordered = [...jobs.values()].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
  for (const j of ordered) {
    if (jobs.size <= MAX_JOBS) break;
    if (j.status === "succeeded" || j.status === "failed") jobs.delete(j.id);
  }
  // Still over? Drop oldest regardless.
  for (const j of ordered) {
    if (jobs.size <= MAX_JOBS) break;
    jobs.delete(j.id);
  }
}

function makeId(): string {
  return (
    Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10)
  );
}

export function createJob(input: {
  vaultId: string;
  urls: string[];
}): Job {
  const job: Job = {
    id: makeId(),
    vaultId: input.vaultId,
    createdAt: new Date().toISOString(),
    status: "queued",
    urls: input.urls.map((u) => ({ url: u, status: "queued" })),
  };
  jobs.set(job.id, job);
  pruneIfNeeded();
  return job;
}

export function getJob(id: string): Job | undefined {
  return jobs.get(id);
}

export function listJobsForVault(vaultId: string): Job[] {
  return [...jobs.values()]
    .filter((j) => j.vaultId === vaultId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 50);
}

export function setJobStatus(id: string, status: JobStatus): void {
  const j = jobs.get(id);
  if (j) j.status = status;
}

export function updateUrl(
  jobId: string,
  index: number,
  patch: Partial<JobUrlResult>,
): void {
  const j = jobs.get(jobId);
  if (!j) return;
  const cur = j.urls[index];
  if (!cur) return;
  j.urls[index] = { ...cur, ...patch };
}
