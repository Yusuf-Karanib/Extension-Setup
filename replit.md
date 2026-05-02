# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Contains a Chrome Extension (Manifest V3) built with Vite + React + TypeScript + Tailwind CSS.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle for API server)

## Artifacts

### Chrome Extension (`artifacts/chrome-extension`)
- **Type**: React + Vite + TypeScript + Tailwind CSS
- **Target**: Chrome Extension Manifest V3
- **Permissions**: `storage`, `activeTab`, `scripting`
- **Entry points**:
  - `popup.html` + `src/main.tsx` → popup UI (React app)
  - `src/content.ts` → content script (IIFE bundle)
- **manifest.json**: lives in `public/` and is copied to `dist/` on build
- **Build output**: `dist/` — load this folder as an unpacked Chrome Extension

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally
- `pnpm --filter @workspace/chrome-extension run build:ext` — build the Chrome Extension into `dist/`

## Chrome Extension Build

The extension uses two separate Vite configs:
1. `vite.config.ts` — builds popup UI (React, ES module format)
2. `vite.content.config.ts` — builds content script as IIFE (browser-compatible)

Run `pnpm --filter @workspace/chrome-extension run build:ext` to produce the `dist/` folder. Then in Chrome:
1. Go to `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked** and select the `artifacts/chrome-extension/dist/` folder

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
