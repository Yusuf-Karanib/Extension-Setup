import { useEffect, useMemo, useState } from "react";
import {
  CustomQA,
  loadCustomQA,
  makeQAId,
  saveCustomQA,
} from "./lib/customQA";

interface ExtractResponse {
  ok: boolean;
  text?: string;
  error?: string;
}

const MAX_SOURCE_CHARS = 16_000;

function requestExtract(
  fieldName: string,
  sourceText: string,
): Promise<ExtractResponse> {
  return new Promise((resolve) => {
    if (
      typeof chrome === "undefined" ||
      !chrome.runtime ||
      !chrome.runtime.sendMessage
    ) {
      resolve({
        ok: false,
        error:
          "AI Extract is only available inside the installed extension. " +
          "Load the extension in Chrome and reopen this page.",
      });
      return;
    }
    try {
      chrome.runtime.sendMessage(
        { type: "AI_EXTRACT", fieldName, sourceText },
        (resp: ExtractResponse | undefined) => {
          const lastErr = chrome.runtime.lastError;
          if (lastErr) {
            resolve({ ok: false, error: lastErr.message });
            return;
          }
          if (!resp) {
            resolve({ ok: false, error: "No response from background." });
            return;
          }
          resolve(resp);
        },
      );
    } catch (err) {
      resolve({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

export default function AddField() {
  const [existing, setExisting] = useState<CustomQA[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [answer, setAnswer] = useState("");
  const [source, setSource] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  useEffect(() => {
    loadCustomQA().then((pairs) => {
      setExisting(pairs);
      setLoaded(true);
    });
  }, []);

  const trimmedName = name.trim();
  const trimmedAnswer = answer.trim();
  const trimmedSource = source.trim();
  const canSave = loaded && trimmedName.length > 0 && trimmedAnswer.length > 0;
  const canExtract = trimmedName.length > 0 && trimmedSource.length > 0;

  const sourceCharsOver = useMemo(
    () => Math.max(0, source.length - MAX_SOURCE_CHARS),
    [source.length],
  );

  async function onExtract() {
    if (!canExtract || extracting) return;
    setExtracting(true);
    setExtractError(null);
    const truncated = source.slice(0, MAX_SOURCE_CHARS);
    const resp = await requestExtract(trimmedName, truncated);
    setExtracting(false);
    if (!resp.ok || !resp.text) {
      setExtractError(resp.error || "Extraction failed.");
      return;
    }
    setAnswer(resp.text);
  }

  async function onSave() {
    if (!canSave || saving) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      const next: CustomQA[] = [
        ...existing,
        { id: makeQAId(), question: trimmedName, answer: trimmedAnswer },
      ];
      await saveCustomQA(next);
      setExisting(next);
      setSaveMsg(`Saved "${trimmedName}".`);
      setName("");
      setAnswer("");
      setSource("");
      setExtractError(null);
    } catch (err) {
      setSaveMsg(
        err instanceof Error ? `Save failed: ${err.message}` : "Save failed.",
      );
    } finally {
      setSaving(false);
    }
  }

  function onSaveAndClose() {
    onSave().then(() => {
      if (
        typeof chrome !== "undefined" &&
        chrome.tabs?.getCurrent &&
        chrome.tabs?.remove
      ) {
        chrome.tabs.getCurrent((tab) => {
          if (tab?.id) chrome.tabs.remove(tab.id);
        });
      } else {
        window.close();
      }
    });
  }

  return (
    <div className="min-h-screen bg-gray-50 font-sans text-gray-800">
      <header className="bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-4">
        <div className="max-w-3xl mx-auto flex items-center gap-3">
          <div className="w-9 h-9 rounded-md bg-white/20 flex items-center justify-center">
            <svg
              className="w-5 h-5 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 4v16m8-8H4"
              />
            </svg>
          </div>
          <div className="flex-1">
            <h1 className="text-white font-semibold text-lg leading-tight tracking-tight">
              Add Custom Field
            </h1>
            <p className="text-indigo-100 text-xs leading-tight">
              Save a question and answer to your personal autofill dictionary
            </p>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-6 space-y-6">
        <section className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm">
          <label
            htmlFor="field-name"
            className="block text-sm font-medium text-gray-700"
          >
            Field name
          </label>
          <p className="text-xs text-gray-500 mt-0.5">
            What is this field called on application forms? E.g. "Work
            Experience", "Years of Python", "Why this company".
          </p>
          <input
            id="field-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Work Experience"
            maxLength={200}
            className="mt-2 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          />
        </section>

        <section className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm">
          <label
            htmlFor="field-answer"
            className="block text-sm font-medium text-gray-700"
          >
            Answer
          </label>
          <p className="text-xs text-gray-500 mt-0.5">
            Type the answer directly, or paste a document below and use AI
            Extract to fill it for you.
          </p>
          <textarea
            id="field-answer"
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="Type your answer here…"
            rows={6}
            className="mt-2 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 resize-y"
          />
        </section>

        <section className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div className="flex-1">
              <label
                htmlFor="field-source"
                className="block text-sm font-medium text-gray-700"
              >
                Or paste source text for AI Extract
              </label>
              <p className="text-xs text-gray-500 mt-0.5">
                Paste a resume, job description, or any document. AI Extract
                pulls the answer for "
                <span className="font-medium text-gray-700">
                  {trimmedName || "your field"}
                </span>
                " from the text and writes it into the Answer box above.
              </p>
            </div>
            <button
              type="button"
              onClick={onExtract}
              disabled={!canExtract || extracting}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              {extracting ? (
                <>
                  <svg
                    className="w-3.5 h-3.5 animate-spin"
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
                      d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
                    />
                  </svg>
                  Extracting…
                </>
              ) : (
                <>
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M13 10V3L4 14h7v7l9-11h-7z"
                    />
                  </svg>
                  AI Extract
                </>
              )}
            </button>
          </div>
          <textarea
            id="field-source"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="Paste resume, job description, or any document text here…"
            rows={8}
            className="mt-3 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 resize-y"
          />
          <div className="mt-1 flex items-center justify-between text-[11px] text-gray-500">
            <span>
              {source.length.toLocaleString()} /{" "}
              {MAX_SOURCE_CHARS.toLocaleString()} characters
              {sourceCharsOver > 0 && (
                <span className="ml-1 text-amber-600">
                  (extra {sourceCharsOver.toLocaleString()} will be trimmed)
                </span>
              )}
            </span>
            {extractError && (
              <span className="text-red-600 truncate ml-3">
                {extractError}
              </span>
            )}
          </div>
        </section>

        <div className="flex items-center justify-between gap-3">
          <div className="text-xs text-gray-500">
            {saveMsg && (
              <span
                className={
                  saveMsg.startsWith("Saved")
                    ? "text-emerald-600 font-medium"
                    : "text-red-600 font-medium"
                }
              >
                {saveMsg}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSave}
              disabled={!canSave || saving}
              className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Save
            </button>
            <button
              type="button"
              onClick={onSaveAndClose}
              disabled={!canSave || saving}
              className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              Save & close
            </button>
          </div>
        </div>

        {existing.length > 0 && (
          <section className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm">
            <h2 className="text-sm font-medium text-gray-700">
              Existing custom fields ({existing.length})
            </h2>
            <ul className="mt-2 divide-y divide-gray-100">
              {existing.slice(-5).reverse().map((q) => (
                <li key={q.id} className="py-2">
                  <p className="text-sm font-medium text-gray-800 truncate">
                    {q.question}
                  </p>
                  <p className="text-xs text-gray-500 line-clamp-2">
                    {q.answer}
                  </p>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-gray-400">
              Manage all entries from the Q&amp;A tab in the popup.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
