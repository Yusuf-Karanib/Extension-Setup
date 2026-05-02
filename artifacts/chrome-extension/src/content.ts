(() => {
  const STORAGE_KEY = "chrome_ext_highlight_enabled";

  let highlightEnabled = false;

  chrome.storage.sync.get([STORAGE_KEY], (result) => {
    highlightEnabled = result[STORAGE_KEY] ?? false;
    if (highlightEnabled) {
      applyHighlight();
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && STORAGE_KEY in changes) {
      highlightEnabled = changes[STORAGE_KEY].newValue;
      if (highlightEnabled) {
        applyHighlight();
      } else {
        removeHighlight();
      }
    }
  });

  function applyHighlight(): void {
    document.querySelectorAll<HTMLElement>("a:not([data-ext-styled])").forEach((el) => {
      el.dataset.extStyled = "true";
      el.style.outline = "2px solid rgba(99, 102, 241, 0.6)";
      el.style.outlineOffset = "2px";
      el.style.borderRadius = "2px";
    });
  }

  function removeHighlight(): void {
    document.querySelectorAll<HTMLElement>("[data-ext-styled]").forEach((el) => {
      el.style.outline = "";
      el.style.outlineOffset = "";
      el.style.borderRadius = "";
      delete el.dataset.extStyled;
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "GET_PAGE_INFO") {
      sendResponse({
        title: document.title,
        url: window.location.href,
        linkCount: document.querySelectorAll("a").length,
        imageCount: document.querySelectorAll("img").length,
        wordCount: document.body.innerText.trim().split(/\s+/).filter(Boolean).length,
      });
    }
    return true;
  });
})();
