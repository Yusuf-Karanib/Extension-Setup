/**
 * Lightweight DOM-based toast utility.
 *
 * Designed to work across every entry point of this extension
 * (popup, dashboard, options, add-field) without a React provider:
 * the host element + animations live in `index.css`, and `showToast`
 * appends a single toast node + auto-dismisses it.
 *
 * Why DOM and not React:
 *   - The extension has 4 separate React entry points; a shared
 *     provider would have to be re-wired into each.
 *   - Toasts are ephemeral, write-only, and don't need React state.
 *   - This file is also imported from places that aren't React
 *     (background-relay listeners, future content-script bridges).
 *
 * Public API:
 *   showToast({ title, description?, kind? })
 *   The host element auto-mounts on first call. Idempotent.
 */

export type ToastKind = "info" | "success" | "error";

export interface ToastOptions {
  title: string;
  description?: string;
  kind?: ToastKind;
  /** Auto-dismiss after this many ms. Pass 0 to disable. Default 3500. */
  durationMs?: number;
}

const HOST_ID = "uv-toast-host";

function ensureHost(): HTMLDivElement {
  let host = document.getElementById(HOST_ID) as HTMLDivElement | null;
  if (host) return host;
  host = document.createElement("div");
  host.id = HOST_ID;
  host.className = "uv-toast-host";
  // aria-live so screen readers announce additions; "polite" so we
  // don't interrupt the user's current focus narration.
  host.setAttribute("role", "status");
  host.setAttribute("aria-live", "polite");
  document.body.appendChild(host);
  return host;
}

function buildIconSvg(kind: ToastKind): string {
  if (kind === "success") {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
  }
  if (kind === "error") {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
  }
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`;
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c] ?? c,
  );
}

export function showToast(options: ToastOptions): void {
  if (typeof document === "undefined") return;
  const kind: ToastKind = options.kind ?? "info";
  const duration = options.durationMs ?? 3500;
  const host = ensureHost();
  const el = document.createElement("div");
  el.className = "uv-toast";
  el.setAttribute("role", "alert");
  el.innerHTML = `
    <span class="uv-toast-icon uv-toast-icon-${kind}">${buildIconSvg(kind)}</span>
    <div class="uv-toast-body">
      <div class="uv-toast-title">${escapeHtml(options.title)}</div>
      ${options.description ? `<div class="uv-toast-desc">${escapeHtml(options.description)}</div>` : ""}
    </div>
    <button class="uv-toast-close" type="button" aria-label="Dismiss">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
    </button>
  `;

  let dismissed = false;
  const dismiss = (): void => {
    if (dismissed) return;
    dismissed = true;
    el.classList.add("uv-toast-leave");
    setTimeout(() => {
      el.remove();
      // Tear down the host once it's empty so we don't leave a
      // permanent fixed-position div behind on pages that only
      // toast once.
      if (host.childElementCount === 0) host.remove();
    }, 220);
  };

  el.querySelector(".uv-toast-close")?.addEventListener("click", dismiss);

  host.appendChild(el);
  if (duration > 0) {
    setTimeout(dismiss, duration);
  }
}
