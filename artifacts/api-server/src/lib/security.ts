// Guardrails for the mass-submit API.
//
//   1. requireBearer — optional shared-secret auth via MASS_SUBMIT_TOKEN.
//      When the env var is set, every mass-submit call must present a
//      matching `Authorization: Bearer <token>` header. Without this
//      gate the API is an open browser-execution proxy.
//
//   2. isSafeTargetUrl — SSRF block. Rejects http(s) URLs whose hostname
//      points at loopback, link-local, RFC1918/private ranges, or the
//      AWS/GCP/Azure metadata host. Without this, anyone with API access
//      can probe internal services through the worker's network.
//
//   3. acquireJobSlot / releaseJobSlot — bounded concurrency. Caps how
//      many mass-submit jobs can run end-to-end at once so a burst of
//      POSTs can't exhaust the shared puppeteer browser or RAM.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { NextFunction, Request, Response } from "express";

export function requireBearer(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const expected = process.env["MASS_SUBMIT_TOKEN"];
  if (!expected) {
    // No token configured = local development. Log loudly the first time
    // a mass-submit request lands so the operator notices.
    if (!warnedAboutMissingToken) {
      warnedAboutMissingToken = true;
      req.log.warn(
        "MASS_SUBMIT_TOKEN is not set — the mass-submit API is open. Set this env var before exposing the backend publicly.",
      );
    }
    next();
    return;
  }
  const header = req.header("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!m || m[1] !== expected) {
    res.status(401).json({ error: "Invalid or missing bearer token." });
    return;
  }
  next();
}

let warnedAboutMissingToken = false;

const PRIVATE_HOST_REGEXES = [
  /^localhost$/i,
  /^127\.[0-9.]+$/,
  /^0\.0\.0\.0$/,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
  /^169\.254\./, // link-local + AWS/GCP metadata 169.254.169.254
  /^::1$/,
  /^fc00:/i,
  /^fd[0-9a-f]{2}:/i,
  /^fe80:/i,
  /^metadata\.google\.internal$/i,
  /^metadata\.azure\.com$/i,
];

export function isSafeTargetUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  const host = parsed.hostname;
  if (!host) return false;
  for (const re of PRIVATE_HOST_REGEXES) {
    if (re.test(host)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// SSRF: deeper async check.
//
// `isSafeTargetUrl` is a cheap regex-based pre-flight gate against literal
// hostnames in the blocklist. It does not catch:
//   - hostnames whose DNS A/AAAA records point inside private ranges
//     (DNS rebinding, internal DNS pointing at RFC1918, etc.)
//   - IP literals in non-canonical encodings (octal, hex, decimal-uint32)
//     that browsers happily resolve to loopback/private space.
//
// `assertSafeTargetUrlAsync` closes both gaps. Every navigation entry point
// (routes/process.ts, lib/worker.ts) calls this *immediately before*
// dispatching the URL to the headless browser. There is still a small TOCTOU
// window (DNS could change between resolution and navigation) — that is an
// accepted residual risk for v0; the next step would be to pin the resolved
// IP and have the headless browser connect to that IP with a Host header.
// ---------------------------------------------------------------------------
const IPISH_HOST_RE = /^[0-9a-fA-FxX:.\[\]]+$/;

export async function assertSafeTargetUrlAsync(raw: string): Promise<void> {
  if (!isSafeTargetUrl(raw)) {
    throw new Error("URL failed safety pre-check (protocol or blocklist).");
  }
  const host = new URL(raw).hostname;

  // Reject IP-literal-looking hostnames that aren't canonical IPv4/IPv6.
  // E.g. http://0177.0.0.1, http://0x7f000001, http://2130706433 — all
  // resolve to 127.0.0.1 in many stacks but bypass a regex blocklist.
  if (IPISH_HOST_RE.test(host) && isIP(host) === 0) {
    throw new Error(`Non-canonical IP literal hostname rejected: ${host}`);
  }

  // Resolve and check every address. `lookup` returns A and/or AAAA depending
  // on system config; passing all:true avoids picking up only one family.
  let addresses: { address: string; family: number }[];
  try {
    addresses = await lookup(host, { all: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`DNS lookup failed for ${host}: ${msg}`);
  }
  if (addresses.length === 0) {
    throw new Error(`DNS lookup returned no addresses for ${host}.`);
  }
  for (const a of addresses) {
    if (!isPublicIp(a.address)) {
      throw new Error(
        `Hostname ${host} resolves to non-public address ${a.address}.`,
      );
    }
  }
}

function isPublicIp(addr: string): boolean {
  for (const re of PRIVATE_HOST_REGEXES) {
    if (re.test(addr)) return false;
  }
  return true;
}

const MAX_CONCURRENT_JOBS = 2;
let activeJobs = 0;
const waiters: (() => void)[] = [];

export async function acquireJobSlot(): Promise<void> {
  if (activeJobs < MAX_CONCURRENT_JOBS) {
    activeJobs++;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
  activeJobs++;
}

export function releaseJobSlot(): void {
  activeJobs--;
  const next = waiters.shift();
  if (next) next();
}
