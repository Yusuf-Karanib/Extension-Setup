import { useEffect, useState } from "react";

interface PageInfo {
  title: string;
  url: string;
  linkCount: number;
  imageCount: number;
  wordCount: number;
}

function App() {
  const [highlightEnabled, setHighlightEnabled] = useState(false);
  const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
  const [note, setNote] = useState("");
  const [savedNote, setSavedNote] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [isExtension, setIsExtension] = useState(false);

  useEffect(() => {
    const hasChromeRuntime =
      typeof chrome !== "undefined" && !!chrome.runtime?.id;
    setIsExtension(hasChromeRuntime);

    if (!hasChromeRuntime) return;

    chrome.storage.sync.get(["chrome_ext_highlight_enabled", "chrome_ext_note"], (result) => {
      setHighlightEnabled(result.chrome_ext_highlight_enabled ?? false);
      setSavedNote(result.chrome_ext_note ?? "");
      setNote(result.chrome_ext_note ?? "");
    });

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id) return;
      chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_INFO" }, (response) => {
        if (chrome.runtime.lastError) return;
        if (response) setPageInfo(response as PageInfo);
      });
    });
  }, []);

  const toggleHighlight = () => {
    const next = !highlightEnabled;
    setHighlightEnabled(next);
    if (!isExtension) return;
    chrome.storage.sync.set({ chrome_ext_highlight_enabled: next });
  };

  const saveNote = () => {
    if (!isExtension) {
      setSavedNote(note);
      setStatus("Saved!");
      setTimeout(() => setStatus(null), 2000);
      return;
    }
    chrome.storage.sync.set({ chrome_ext_note: note }, () => {
      setSavedNote(note);
      setStatus("Saved!");
      setTimeout(() => setStatus(null), 2000);
    });
  };

  return (
    <div className="w-[380px] min-h-[200px] bg-white font-sans text-sm text-gray-800">
      <header className="bg-indigo-600 px-4 py-3 flex items-center gap-2">
        <div className="w-6 h-6 rounded bg-white/20 flex items-center justify-center">
          <svg className="w-3.5 h-3.5 text-white" fill="currentColor" viewBox="0 0 20 20">
            <path d="M10 2a8 8 0 100 16A8 8 0 0010 2zm0 14a6 6 0 110-12 6 6 0 010 12z"/>
            <path d="M10 6a1 1 0 011 1v3.586l2.707 2.707a1 1 0 01-1.414 1.414l-3-3A1 1 0 019 11V7a1 1 0 011-1z"/>
          </svg>
        </div>
        <span className="text-white font-semibold tracking-tight">My Extension</span>
        <span className="ml-auto text-indigo-200 text-xs">v1.0.0</span>
      </header>

      <div className="p-4 space-y-4">
        {pageInfo && (
          <section>
            <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-2">Current Page</p>
            <p className="font-medium text-gray-900 truncate mb-0.5">{pageInfo.title}</p>
            <p className="text-xs text-gray-400 truncate mb-3">{pageInfo.url}</p>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: "Links", value: pageInfo.linkCount },
                { label: "Images", value: pageInfo.imageCount },
                { label: "Words", value: pageInfo.wordCount.toLocaleString() },
              ].map(({ label, value }) => (
                <div key={label} className="bg-gray-50 rounded-lg p-2 text-center">
                  <p className="text-lg font-bold text-indigo-600">{value}</p>
                  <p className="text-xs text-gray-400">{label}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {!pageInfo && !isExtension && (
          <div className="bg-indigo-50 border border-indigo-100 rounded-lg p-3 text-xs text-indigo-700">
            <strong>Preview mode</strong> — Load this as an unpacked extension in Chrome to see live page data.
          </div>
        )}

        <section>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-gray-800">Highlight Links</p>
              <p className="text-xs text-gray-400">Outline all links on the page</p>
            </div>
            <button
              onClick={toggleHighlight}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 ${
                highlightEnabled ? "bg-indigo-600" : "bg-gray-200"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  highlightEnabled ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        </section>

        <div className="border-t border-gray-100" />

        <section>
          <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-2">Quick Note</p>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Jot something down..."
            rows={3}
            className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent placeholder:text-gray-300"
          />
          <div className="flex items-center justify-between mt-2">
            <span className="text-xs text-green-600 font-medium">{status}</span>
            <button
              onClick={saveNote}
              disabled={note === savedNote}
              className="px-3 py-1.5 rounded-md bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              Save
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

export default App;
