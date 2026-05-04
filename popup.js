/**
 * Popup Script — AI Page Summarizer
 * Orchestrates UI state, communicates with background worker and content script.
 */

// ─── DOM References ────────────────────────────────────────────────────────────

const $ = id => document.getElementById(id);

const ui = {
  pageTitle:       $("pageTitle"),
  pageUrl:         $("pageUrl"),
  pageFavicon:     $("pageFavicon"),
  summarizeBtn:    $("summarizeBtn"),
  clearBtn:        $("clearBtn"),
  loadingPane:     $("loadingPane"),
  loadingLabel:    $("loadingLabel"),
  errorPane:       $("errorPane"),
  errorTitle:      $("errorTitle"),
  errorBody:       $("errorBody"),
  errorAction:     $("errorAction"),
  outputPane:      $("outputPane"),
  setupPane:       $("setupPane"),
  categoryBadge:   $("categoryBadge"),
  readingTime:     $("readingTime"),
  wordCount:       $("wordCount"),
  sentimentBadge:  $("sentimentBadge"),
  sentimentSep:    $("sentimentSep"),
  cacheNotice:     $("cacheNotice"),
  summaryList:     $("summaryList"),
  insightList:     $("insightList"),
  insightsSection: $("insightsSection"),
  keywordsSection: $("keywordsSection"),
  keywordChips:    $("keywordChips"),
  highlightToggle: $("highlightToggle"),
  copyBtn:         $("copyBtn"),
  refreshBtn:      $("refreshBtn"),
  themeToggle:     $("themeToggle"),
  openOptions:     $("openOptions"),
  setupBtn:        $("setupBtn"),
  modeSelector:    $("modeSelector"),
};

// ─── State ─────────────────────────────────────────────────────────────────────

let currentTab = null;
let currentSummary = null;
let isHighlighting = false;

// ─── Init ──────────────────────────────────────────────────────────────────────

async function init() {
  // Load & apply theme
  const { theme } = await storageGet({ theme: "dark" });
  applyTheme(theme);

  // Get active tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;

  // Populate page info
  populatePageInfo(tab);

  // Check if API key is set
  const { apiKey } = await storageGet({ apiKey: "" });
  if (!apiKey) {
    showPane("setup");
    return;
  }

  // Check cache for this URL
  const cached = await chrome.runtime.sendMessage({
    type: "SUMMARIZE",
    payload: { url: tab.url, content: "", title: tab.title, mode: getMode() }
  });

  // Don't auto-show; just let user trigger
  showPane("idle");
}

// ─── Page Info ─────────────────────────────────────────────────────────────────

function populatePageInfo(tab) {
  const title = tab.title || "Untitled Page";
  const url = new URL(tab.url);

  ui.pageTitle.textContent = title;
  ui.pageUrl.textContent = url.hostname + (url.pathname !== "/" ? url.pathname.slice(0, 30) : "");

  // Try favicon
  if (tab.favIconUrl) {
    const img = document.createElement("img");
    img.src = tab.favIconUrl;
    img.alt = "";
    img.onerror = () => { ui.pageFavicon.textContent = "⬡"; };
    ui.pageFavicon.textContent = "";
    ui.pageFavicon.appendChild(img);
  }
}

// ─── Summarize Flow ────────────────────────────────────────────────────────────

async function summarize(forceRefresh = false) {
  if (!currentTab) return;

  // Clear highlights if any
  if (isHighlighting) {
    ui.highlightToggle.checked = false;
    sendClearHighlights();
    isHighlighting = false;
  }

  showPane("loading");
  ui.summarizeBtn.disabled = true;

  try {
    // Step 1: Extract content from page
    setLoadingLabel("Extracting content…");
    const extracted = await extractContent();

    if (!extracted.content || extracted.content.length < 50) {
      throw new Error("Could not extract meaningful content from this page. Try an article or blog post.");
    }

    // Step 2: Send to background for AI processing
    setLoadingLabel("Analysing with AI…");

    // Clear cache if forced refresh
    if (forceRefresh) {
      await chrome.runtime.sendMessage({
        type: "CLEAR_CACHE",
        payload: { url: currentTab.url }
      });
    }

    const response = await chrome.runtime.sendMessage({
      type: "SUMMARIZE",
      payload: {
        url: currentTab.url,
        content: extracted.content,
        title: extracted.title,
        mode: getMode()
      }
    });

    if (!response.ok) {
      handleApiError(response.error);
      return;
    }

    currentSummary = response.data;
    renderSummary(response.data);
    showPane("output");

  } catch (err) {
    showError("Extraction Failed", err.message);
  } finally {
    ui.summarizeBtn.disabled = false;
  }
}

async function extractContent() {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(
      currentTab.id,
      { type: "EXTRACT_CONTENT" },
      response => {
        if (chrome.runtime.lastError) {
          // Content script not ready — inject it
          chrome.scripting.executeScript({
            target: { tabId: currentTab.id },
            files: ["content.js"]
          }).then(() => {
            setTimeout(() => {
              chrome.tabs.sendMessage(
                currentTab.id,
                { type: "EXTRACT_CONTENT" },
                r => {
                  if (chrome.runtime.lastError || !r?.ok) {
                    reject(new Error("Unable to access page content. This may be a restricted page."));
                  } else {
                    resolve(r.data);
                  }
                }
              );
            }, 300);
          }).catch(() => reject(new Error("Unable to access this page.")));
          return;
        }
        if (!response?.ok) reject(new Error(response?.error || "Extraction failed."));
        else resolve(response.data);
      }
    );
  });
}

// ─── Render ────────────────────────────────────────────────────────────────────

function renderSummary(data) {
  // Meta strip
  ui.categoryBadge.textContent = data.category || "General";
  ui.readingTime.innerHTML = `
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
    ${data.readingTime ?? "—"} min
  `;
  ui.wordCount.innerHTML = `
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="17" y1="10" x2="3" y2="10"/><line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="14" x2="3" y2="14"/><line x1="17" y1="18" x2="3" y2="18"/></svg>
    ${(data.wordCount || 0).toLocaleString()} words
  `;

  const sentimentMap = {
    positive: { label: "↑ Positive", cls: "positive" },
    negative: { label: "↓ Negative", cls: "negative" },
    mixed: { label: "◈ Mixed", cls: "mixed" },
    neutral: { label: "◇ Neutral", cls: "neutral" }
  };
  const s = sentimentMap[data.sentiment] || sentimentMap.neutral;
  ui.sentimentBadge.textContent = s.label;
  ui.sentimentBadge.className = `meta-stat sentiment ${s.cls}`;

  // Cache notice
  ui.cacheNotice.hidden = !data.fromCache;

  // Summary bullets
  ui.summaryList.innerHTML = "";
  (data.summary || []).forEach((point, i) => {
    const li = document.createElement("li");
    li.style.animationDelay = `${i * 40}ms`;
    li.textContent = sanitizeText(point); // XSS safe — textContent only
    ui.summaryList.appendChild(li);
  });

  // Insights
  const insights = data.insights || [];
  ui.insightsSection.hidden = insights.length === 0;
  ui.insightList.innerHTML = "";
  insights.forEach((insight, i) => {
    const li = document.createElement("li");
    li.style.animationDelay = `${i * 40 + 100}ms`;
    li.textContent = sanitizeText(insight);
    ui.insightList.appendChild(li);
  });

  // Keywords
  const keywords = data.keywords || [];
  ui.keywordsSection.hidden = keywords.length === 0;
  ui.keywordChips.innerHTML = "";
  keywords.forEach(kw => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = sanitizeText(kw);
    ui.keywordChips.appendChild(chip);
  });
}

// ─── UI State Machine ──────────────────────────────────────────────────────────

function showPane(state) {
  ui.loadingPane.hidden = state !== "loading";
  ui.errorPane.hidden = state !== "error";
  ui.outputPane.hidden = state !== "output";
  ui.setupPane.hidden = state !== "setup";
  // "idle" = all hidden (just controls visible)
}

function setLoadingLabel(text) {
  ui.loadingLabel.textContent = text;
}

function showError(title, body, actionLabel, actionFn) {
  ui.errorTitle.textContent = title;
  ui.errorBody.textContent = body;
  if (actionLabel && actionFn) {
    ui.errorAction.textContent = actionLabel;
    ui.errorAction.hidden = false;
    ui.errorAction.onclick = actionFn;
  } else {
    ui.errorAction.hidden = true;
  }
  showPane("error");
}

function handleApiError(errorCode) {
  if (errorCode === "NO_API_KEY") {
    showError(
      "API Key Required",
      "Configure your AI provider API key in Settings to use this extension.",
      "Open Settings",
      () => chrome.runtime.openOptionsPage()
    );
    return;
  }

  const messages = {
    "401": "Invalid API key. Please check your credentials in Settings.",
    "403": "Access denied. Verify your API key has the required permissions.",
    "429": "Rate limit reached. Please wait a moment and try again.",
    "500": "The AI service is temporarily unavailable. Try again shortly.",
    "503": "The AI service is down. Try again in a few minutes."
  };

  const knownMsg = Object.entries(messages).find(([code]) => errorCode?.includes(code));
  showError(
    "AI Request Failed",
    knownMsg ? knownMsg[1] : `Error: ${errorCode || "Unknown error occurred."}`,
    "Try Again",
    () => summarize(true)
  );
}

// ─── Highlighting ──────────────────────────────────────────────────────────────

function sendHighlights(keywords) {
  chrome.runtime.sendMessage({ type: "HIGHLIGHT", keywords });
}

function sendClearHighlights() {
  chrome.runtime.sendMessage({ type: "CLEAR_HIGHLIGHTS" });
}

// ─── Copy ─────────────────────────────────────────────────────────────────────

function copySummary() {
  if (!currentSummary) return;

  const lines = [
    `📄 ${currentTab?.title || "Page Summary"}`,
    `🌐 ${currentTab?.url || ""}`,
    "",
    "── SUMMARY ──",
    ...(currentSummary.summary || []).map(p => `• ${p}`),
    "",
    "── KEY INSIGHTS ──",
    ...(currentSummary.insights || []).map(i => `◆ ${i}`),
    "",
    `📖 ${currentSummary.readingTime} min read · ${(currentSummary.wordCount || 0).toLocaleString()} words`,
    `🏷 ${currentSummary.category}`,
    "",
    `Generated by LENS.AI`
  ].join("\n");

  navigator.clipboard.writeText(lines).then(() => {
    ui.copyBtn.classList.add("copied");
    ui.copyBtn.textContent = "✓ Copied";
    setTimeout(() => {
      ui.copyBtn.classList.remove("copied");
      ui.copyBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy`;
    }, 2000);
  });
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function getMode() {
  const checked = document.querySelector('input[name="mode"]:checked');
  return checked?.value || "full";
}

function sanitizeText(str) {
  // Used with textContent only — this is belt-and-suspenders
  return String(str || "").replace(/[<>]/g, "");
}

function applyTheme(theme) {
  document.body.classList.toggle("light", theme === "light");
}

function storageGet(defaults) {
  return new Promise(resolve => chrome.storage.sync.get(defaults, resolve));
}

function storageSet(data) {
  return new Promise(resolve => chrome.storage.sync.set(data, resolve));
}

// ─── Event Listeners ───────────────────────────────────────────────────────────

ui.summarizeBtn.addEventListener("click", () => summarize(false));
ui.clearBtn.addEventListener("click", () => {
  currentSummary = null;
  if (isHighlighting) { sendClearHighlights(); isHighlighting = false; }
  ui.highlightToggle.checked = false;
  showPane("idle");
});
ui.refreshBtn.addEventListener("click", () => summarize(true));
ui.copyBtn.addEventListener("click", copySummary);

ui.highlightToggle.addEventListener("change", () => {
  isHighlighting = ui.highlightToggle.checked;
  if (isHighlighting && currentSummary?.keywords?.length) {
    sendHighlights(currentSummary.keywords);
  } else {
    sendClearHighlights();
  }
});

ui.themeToggle.addEventListener("click", async () => {
  const isLight = document.body.classList.toggle("light");
  await storageSet({ theme: isLight ? "light" : "dark" });
});

ui.openOptions.addEventListener("click", () => chrome.runtime.openOptionsPage());
ui.setupBtn?.addEventListener("click", () => chrome.runtime.openOptionsPage());
ui.errorAction.addEventListener("click", () => {}); // handler set dynamically

// Keyboard: Enter on summarize button area
document.addEventListener("keydown", e => {
  if (e.key === "Enter" && document.activeElement === ui.summarizeBtn) {
    summarize(false);
  }
});

// ─── Boot ─────────────────────────────────────────────────────────────────────

init().catch(err => {
  showError("Startup Error", err.message);
});
