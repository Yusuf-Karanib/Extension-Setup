import { useCallback, useRef, useState } from "react";
import { parseDocumentText, type DocumentHint } from "../lib/vault-parser";
import {
  mergeParsedIntoVault,
  type TabId,
  type VaultData,
} from "../lib/vault";

const MAX_PDF_BYTES = 15 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

type Stage =
  | { kind: "idle" }
  | { kind: "extracting"; fileName: string; page: number; totalPages: number }
  | { kind: "parsing"; fileName: string }
  | {
      kind: "success";
      fileName: string;
      changedFields: number;
      detectedDomain?: TabId;
    }
  | { kind: "error"; fileName?: string; message: string };

const HINT_OPTIONS: { value: DocumentHint; label: string; emoji: string }[] = [
  { value: "auto", label: "Auto", emoji: "✨" },
  { value: "jobs", label: "Resume", emoji: "💼" },
  { value: "startups", label: "Pitch Deck", emoji: "🚀" },
  { value: "rentals", label: "Lease / Rental", emoji: "🏠" },
  { value: "freelance", label: "Freelance Bio", emoji: "🛠️" },
];

interface DocumentParserProps {
  /**
   * Latest in-memory vault data from the parent. Passed by ref-like prop
   * so the parser merges against the freshest state, avoiding a
   * read-modify-write race with the popup's debounced auto-save.
   */
  currentData: VaultData;
  /** Called with the merged vault and the number of newly-imported fields. */
  onApply: (merged: VaultData, changedFields: number) => void;
  defaultHint?: DocumentHint;
}

export default function DocumentParser({
  currentData,
  onApply,
  defaultHint = "auto",
}: DocumentParserProps) {
  const [hint, setHint] = useState<DocumentHint>(defaultHint);
  const [overwrite, setOverwrite] = useState(false);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Always read the freshest data inside the async handler.
  const currentDataRef = useRef(currentData);
  currentDataRef.current = currentData;

  const handleFile = useCallback(
    async (file: File) => {
      setStage({
        kind: "extracting",
        fileName: file.name,
        page: 0,
        totalPages: 0,
      });
      try {
        // Dynamic import keeps pdf.js out of the popup's initial bundle.
        const { extractPdfText } = await import("../lib/pdf");
        const { text } = await extractPdfText(file, ({ page, totalPages }) => {
          setStage({
            kind: "extracting",
            fileName: file.name,
            page,
            totalPages,
          });
        });

        setStage({ kind: "parsing", fileName: file.name });

        const parsed = await parseDocumentText(text, hint);
        const { merged, changedFields } = mergeParsedIntoVault(
          currentDataRef.current,
          parsed.vault,
          overwrite,
        );

        if (changedFields > 0) {
          onApply(merged, changedFields);
        }

        setStage({
          kind: "success",
          fileName: file.name,
          changedFields,
          detectedDomain: parsed.detectedDomain,
        });

        setTimeout(() => {
          setStage((s) => (s.kind === "success" ? { kind: "idle" } : s));
        }, 4000);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Something went wrong.";
        setStage({ kind: "error", fileName: file.name, message });
      }
    },
    [hint, overwrite, onApply],
  );

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = "";
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  const isBusy = stage.kind === "extracting" || stage.kind === "parsing";

  return (
    <div className="rounded-lg border border-indigo-100 bg-gradient-to-br from-indigo-50/60 to-violet-50/40 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-700 uppercase tracking-wider">
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2a4 4 0 014-4h4m-3-4l3 4-3 4M3 12a9 9 0 1018 0 9 9 0 00-18 0z" />
          </svg>
          Import from PDF
        </div>
        <div className="flex items-center gap-1">
          {HINT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setHint(opt.value)}
              disabled={isBusy}
              title={opt.label}
              className={`text-[10px] px-1.5 py-0.5 rounded font-medium transition-colors ${
                hint === opt.value
                  ? "bg-indigo-600 text-white"
                  : "text-indigo-700 hover:bg-indigo-100"
              } disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              <span className="mr-0.5">{opt.emoji}</span>
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <DropZone
        isDragging={isDragging}
        isBusy={isBusy}
        stage={stage}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!isBusy) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
      />

      <div className="flex items-center justify-between text-[10px] text-gray-500">
        <label className="flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={overwrite}
            onChange={(e) => setOverwrite(e.target.checked)}
            className="w-3 h-3 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 focus:ring-1"
          />
          <span>Overwrite existing values</span>
        </label>
        {stage.kind === "error" && (
          <button
            onClick={() => setStage({ kind: "idle" })}
            className="text-indigo-600 hover:text-indigo-700 font-medium"
          >
            Dismiss
          </button>
        )}
      </div>

      <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 leading-snug">
        <strong>Heads up:</strong> PDF text is sent to your Supabase project's
        AI parser to extract fields. The PDF file itself never leaves your
        browser. Don't import documents you can't share with that service.
      </p>

      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={handleFileSelect}
        className="hidden"
      />
    </div>
  );
}

interface DropZoneProps {
  isDragging: boolean;
  isBusy: boolean;
  stage: Stage;
  onClick: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
}

function DropZone({
  isDragging,
  isBusy,
  stage,
  onClick,
  onDragOver,
  onDragLeave,
  onDrop,
}: DropZoneProps) {
  const baseClasses =
    "rounded-md border-2 border-dashed px-3 py-2.5 transition-all cursor-pointer text-center";
  const stateClasses = (() => {
    if (stage.kind === "error") {
      return "border-rose-300 bg-rose-50/60";
    }
    if (stage.kind === "success") {
      return "border-emerald-300 bg-emerald-50/60";
    }
    if (isDragging) {
      return "border-indigo-400 bg-indigo-100/60 scale-[1.01]";
    }
    if (isBusy) {
      return "border-indigo-300 bg-white/80 cursor-wait";
    }
    return "border-indigo-200 bg-white/70 hover:border-indigo-400 hover:bg-white";
  })();

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={isBusy ? undefined : onClick}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`${baseClasses} ${stateClasses}`}
    >
      <StageContent stage={stage} isDragging={isDragging} />
    </div>
  );
}

function StageContent({
  stage,
  isDragging,
}: {
  stage: Stage;
  isDragging: boolean;
}) {
  if (stage.kind === "extracting") {
    const pct =
      stage.totalPages > 0
        ? Math.round((stage.page / stage.totalPages) * 100)
        : 0;
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-center gap-1.5 text-[11px] text-indigo-700 font-medium">
          <Spinner />
          Reading {truncate(stage.fileName, 30)}…
        </div>
        <div className="h-1 bg-indigo-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="text-[10px] text-gray-500">
          Page {stage.page} of {stage.totalPages || "?"}
        </div>
      </div>
    );
  }

  if (stage.kind === "parsing") {
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-center gap-1.5 text-[11px] text-indigo-700 font-medium">
          <Spinner />
          Extracting profile fields with AI…
        </div>
        <div className="text-[10px] text-gray-500">
          {truncate(stage.fileName, 32)}
        </div>
      </div>
    );
  }

  if (stage.kind === "success") {
    return (
      <div className="space-y-0.5">
        <div className="flex items-center justify-center gap-1.5 text-[11px] text-emerald-700 font-semibold">
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={3}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
          {stage.changedFields > 0
            ? `Imported ${stage.changedFields} field${stage.changedFields === 1 ? "" : "s"}`
            : "No new fields to import"}
        </div>
        <div className="text-[10px] text-gray-500">
          {truncate(stage.fileName, 28)}
          {stage.detectedDomain ? ` · detected ${stage.detectedDomain}` : ""}
        </div>
      </div>
    );
  }

  if (stage.kind === "error") {
    return (
      <div className="space-y-0.5 text-left">
        <div className="flex items-center gap-1.5 text-[11px] text-rose-700 font-semibold justify-center">
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.74-2.99l-6.93-12a2 2 0 00-3.48 0l-6.93 12A2 2 0 005.07 19z" />
          </svg>
          Couldn't import
        </div>
        <div className="text-[10px] text-rose-600 text-center px-2 break-words">
          {stage.message}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-center gap-1.5 text-[11px] text-gray-700 font-medium">
        <svg className="w-3.5 h-3.5 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
        </svg>
        {isDragging ? "Drop your PDF" : "Drop a PDF or click to browse"}
      </div>
      <div className="text-[10px] text-gray-500">
        Resume, pitch deck, lease history… up to {formatBytes(MAX_PDF_BYTES)}
      </div>
    </div>
  );
}

function Spinner() {
  return (
    <svg
      className="w-3 h-3 animate-spin"
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
      />
    </svg>
  );
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
