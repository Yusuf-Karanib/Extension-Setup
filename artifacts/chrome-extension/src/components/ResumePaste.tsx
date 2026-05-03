import { useState } from "react";
import { parseDocumentText } from "../lib/vault-parser";
import type { JobsData } from "../lib/vault";

const MAX_TEXT_CHARS = 30_000;

type Stage =
  | { kind: "idle"; error?: string }
  | { kind: "parsing" }
  | { kind: "review"; draft: JobsData; changedFields: number };

interface ResumePasteProps {
  /** Current Jobs slice (used to seed the review form for un-parsed fields). */
  currentJobs: JobsData;
  /**
   * Called only when the user explicitly clicks "Save to Vault". The parent
   * is responsible for merging this into the vault and persisting.
   */
  onSave: (next: JobsData, changedFields: number) => void;
}

/** Build the review draft from existing Jobs data + parsed fields.
 *  Parsed values override existing ones so the user sees what the AI
 *  pulled, but they're free to edit anything before saving. */
function buildDraft(
  current: JobsData,
  parsed: Partial<JobsData>,
): { draft: JobsData; changedFields: number } {
  const draft: JobsData = { ...current };
  let changedFields = 0;
  for (const key of Object.keys(draft) as (keyof JobsData)[]) {
    const incoming = parsed[key];
    if (typeof incoming !== "string") continue;
    const trimmed = incoming.trim();
    if (!trimmed) continue;
    if (trimmed === draft[key]) continue;
    draft[key] = trimmed;
    changedFields += 1;
  }
  return { draft, changedFields };
}

export default function ResumePaste({ currentJobs, onSave }: ResumePasteProps) {
  const [text, setText] = useState("");
  const [stage, setStage] = useState<Stage>({ kind: "idle" });

  async function handleParse() {
    const trimmed = text.trim();
    if (!trimmed) {
      setStage({ kind: "idle", error: "Paste your resume text first." });
      return;
    }
    setStage({ kind: "parsing" });
    try {
      const result = await parseDocumentText(
        trimmed.slice(0, MAX_TEXT_CHARS),
        "jobs",
      );
      // Strict domain isolation: only consume the jobs slice, even if the
      // parser returned data for other domains.
      const parsedJobs = (result.vault.jobs ?? {}) as Partial<JobsData>;
      const { draft, changedFields } = buildDraft(currentJobs, parsedJobs);
      setStage({ kind: "review", draft, changedFields });
    } catch (err) {
      setStage({
        kind: "idle",
        error: err instanceof Error ? err.message : "Parse failed.",
      });
    }
  }

  function updateDraft<K extends keyof JobsData>(field: K, value: string) {
    setStage((prev) =>
      prev.kind === "review"
        ? { ...prev, draft: { ...prev.draft, [field]: value } }
        : prev,
    );
  }

  function handleCancelReview() {
    setStage({ kind: "idle" });
  }

  function handleSave() {
    if (stage.kind !== "review") return;
    onSave(stage.draft, stage.changedFields);
    setText("");
    setStage({ kind: "idle" });
  }

  if (stage.kind === "review") {
    return (
      <ReviewPanel
        draft={stage.draft}
        changedFields={stage.changedFields}
        onChange={updateDraft}
        onCancel={handleCancelReview}
        onSave={handleSave}
      />
    );
  }

  const isParsing = stage.kind === "parsing";
  const errorMsg = stage.kind === "idle" ? stage.error : undefined;
  const overChars = Math.max(0, text.length - MAX_TEXT_CHARS);

  return (
    <div className="rounded-lg border border-indigo-100 bg-gradient-to-br from-indigo-50/60 to-violet-50/40 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-700 uppercase tracking-wider">
          <svg
            className="w-3 h-3"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth={2.5}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
            />
          </svg>
          Paste Resume
        </div>
        <span className="text-[10px] text-gray-500">
          {text.length.toLocaleString()} / {MAX_TEXT_CHARS.toLocaleString()}
          {overChars > 0 && (
            <span className="ml-1 text-amber-600">
              (extra {overChars.toLocaleString()} trimmed)
            </span>
          )}
        </span>
      </div>

      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Paste your resume text here. Click Parse to extract your jobs profile, then review before saving."
        rows={6}
        disabled={isParsing}
        className="w-full rounded-md border border-indigo-200 bg-white/80 px-2.5 py-2 text-xs placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-y disabled:opacity-60"
      />

      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 leading-snug flex-1">
          Resume text is sent to your Supabase parser; nothing is saved until
          you click <strong>Save to Vault</strong>.
        </p>
        <button
          type="button"
          onClick={handleParse}
          disabled={isParsing || text.trim().length === 0}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-gray-300 disabled:cursor-not-allowed"
        >
          {isParsing ? (
            <>
              <Spinner />
              Parsing…
            </>
          ) : (
            <>
              <svg
                className="w-3 h-3"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                strokeWidth={2.5}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M13 10V3L4 14h7v7l9-11h-7z"
                />
              </svg>
              Parse
            </>
          )}
        </button>
      </div>

      {errorMsg && (
        <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1">
          {errorMsg}
        </div>
      )}
    </div>
  );
}

interface ReviewPanelProps {
  draft: JobsData;
  changedFields: number;
  onChange: <K extends keyof JobsData>(field: K, value: string) => void;
  onCancel: () => void;
  onSave: () => void;
}

const REVIEW_FIELDS: {
  key: keyof JobsData;
  label: string;
  type?: string;
  prefix?: string;
  placeholder?: string;
  rows?: number;
}[] = [
  { key: "fullName", label: "Full Name", placeholder: "Jane Doe" },
  { key: "email", label: "Email", type: "email", placeholder: "jane@example.com" },
  { key: "resumeLink", label: "Resume Link", type: "url", placeholder: "https://…" },
  { key: "linkedinUrl", label: "LinkedIn URL", type: "url", placeholder: "linkedin.com/in/…" },
  { key: "portfolioUrl", label: "Portfolio URL", type: "url", placeholder: "yourportfolio.com" },
  { key: "targetSalary", label: "Target Salary", prefix: "$", placeholder: "120,000" },
  { key: "yearsExperience", label: "Years of Experience", type: "number", placeholder: "5" },
  { key: "preferredLocations", label: "Preferred Locations", placeholder: "Remote, NYC, SF" },
  { key: "skills", label: "Top Skills", placeholder: "React, TypeScript, Node.js", rows: 2 },
  { key: "workAuthorization", label: "Work Authorization", placeholder: "Citizen / Visa / …" },
];

function ReviewPanel({
  draft,
  changedFields,
  onChange,
  onCancel,
  onSave,
}: ReviewPanelProps) {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 uppercase tracking-wider">
            <svg
              className="w-3 h-3"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth={2.5}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
              />
            </svg>
            Edit &amp; Review
          </div>
          <p className="text-[10px] text-gray-600 leading-snug mt-0.5">
            {changedFields > 0
              ? `Parsed ${changedFields} field${changedFields === 1 ? "" : "s"}. Review and edit before saving — nothing is committed yet.`
              : "No new fields detected. You can still edit and save."}
          </p>
        </div>
      </div>

      <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
        {REVIEW_FIELDS.map((f) => (
          <ReviewField
            key={f.key}
            id={`review-${f.key}`}
            label={f.label}
            value={draft[f.key]}
            type={f.type}
            prefix={f.prefix}
            placeholder={f.placeholder}
            rows={f.rows}
            onChange={(v) => onChange(f.key, v)}
          />
        ))}
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onSave}
          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          <svg
            className="w-3 h-3"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth={3}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M5 13l4 4L19 7"
            />
          </svg>
          Save to Vault
        </button>
      </div>
    </div>
  );
}

interface ReviewFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  prefix?: string;
  placeholder?: string;
  rows?: number;
}

function ReviewField({
  id,
  label,
  value,
  onChange,
  type = "text",
  prefix,
  placeholder,
  rows,
}: ReviewFieldProps) {
  return (
    <div>
      <label
        htmlFor={id}
        className="block text-[11px] font-medium text-gray-600 mb-0.5"
      >
        {label}
      </label>
      {rows ? (
        <textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={rows}
          placeholder={placeholder}
          className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs placeholder:text-gray-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-none"
        />
      ) : (
        <div className="relative">
          {prefix && (
            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 text-xs pointer-events-none">
              {prefix}
            </span>
          )}
          <input
            id={id}
            type={type}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className={`w-full rounded-md border border-gray-200 bg-white py-1.5 pr-2.5 text-xs placeholder:text-gray-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent ${
              prefix ? "pl-6" : "pl-2.5"
            }`}
          />
        </div>
      )}
    </div>
  );
}

function Spinner() {
  return (
    <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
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
        d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
      />
    </svg>
  );
}
