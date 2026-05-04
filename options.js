/**
 * Options Page Script — AI Page Summarizer
 * Handles API key storage per-provider, live key switching, and settings management.
 */

const PROVIDER_LINKS = {
  anthropic: "https://console.anthropic.com/settings/keys",
  openai:    "https://platform.openai.com/api-keys",
  gemini:    "https://aistudio.google.com/app/apikey",
  groq:      "https://console.groq.com/keys"
};

const PROVIDER_DEFAULTS = {
  anthropic: "claude-opus-4-5",
  openai:    "gpt-4o-mini",
  gemini:    "gemini-1.5-flash",
  groq:      "llama-3.1-8b-instant"
};

const VALID_KEY_PATTERNS = {
  anthropic: /^sk-ant-/,
  openai:    /^sk-/,
  gemini:    /^AIza/,
  groq:      /^gsk_/
};

const $ = id => document.getElementById(id);

// ─── DOM ──────────────────────────────────────────────────────────────────────

const apiKeyInput   = $("apiKey");
const modelInput    = $("model");
const revealBtn     = $("revealBtn");
const saveBtn       = $("saveBtn");
const saveMsg       = $("saveMsg");
const keyStatus     = $("keyStatus");
const cacheStatus   = $("cacheStatus");
const clearCacheBtn = $("clearCacheBtn");
const apiKeyLink    = $("apiKeyLink");
const modelHint     = $("modelHint");

// ─── In-memory key cache (all providers loaded at init) ───────────────────────
const apiKeys = { anthropic: "", openai: "", gemini: "", groq: "" };

// ─── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  const stored = await storageGet({
    provider:         "anthropic",
    model:            "",
    apiKey_anthropic: "",
    apiKey_openai:    "",
    apiKey_gemini:    "",
    apiKey_groq:      ""
  });

  apiKeys.anthropic = stored.apiKey_anthropic || "";
  apiKeys.openai    = stored.apiKey_openai    || "";
  apiKeys.gemini    = stored.apiKey_gemini    || "";
  apiKeys.groq      = stored.apiKey_groq      || "";

  const currentProvider = stored.provider || "anthropic";

  document.querySelectorAll('input[name="provider"]').forEach(r => {
    r.checked = r.value === currentProvider;
  });

  apiKeyInput.value = apiKeys[currentProvider] || "";
  modelInput.value  = stored.model || "";

  updateProviderUI(currentProvider);
  if (apiKeyInput.value) showKeyStatus(apiKeyInput.value, currentProvider);

  document.querySelectorAll('input[name="provider"]').forEach(r => {
    r.addEventListener("change", () => {
      const newProvider = r.value;
      apiKeyInput.value = apiKeys[newProvider] || "";
      apiKeyInput.type  = "password";
      keyStatus.hidden  = true;
      updateProviderUI(newProvider);
      if (apiKeyInput.value) showKeyStatus(apiKeyInput.value, newProvider);
    });
  });
}

// ─── Provider UI ──────────────────────────────────────────────────────────────

function updateProviderUI(provider) {
  apiKeyLink.href         = PROVIDER_LINKS[provider]  || "#";
  apiKeyLink.textContent  = "Get key →";
  modelHint.textContent   = `Default: ${PROVIDER_DEFAULTS[provider] || "—"}`;
  apiKeyInput.placeholder = `Paste your ${capitalize(provider)} API key here…`;
}

// ─── Reveal ───────────────────────────────────────────────────────────────────

revealBtn.addEventListener("click", () => {
  const isHidden = apiKeyInput.type === "password";
  apiKeyInput.type = isHidden ? "text" : "password";
  revealBtn.setAttribute("aria-label", isHidden ? "Hide API key" : "Show API key");
  revealBtn.innerHTML = isHidden
    ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
        <line x1="1" y1="1" x2="23" y2="23"/>
      </svg>`
    : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
        <circle cx="12" cy="12" r="3"/>
      </svg>`;
});

// ─── Live Validation ───────────────────────────────────────────────────────────

apiKeyInput.addEventListener("input", () => {
  const key = apiKeyInput.value.trim();
  if (key.length > 8) showKeyStatus(key, getSelectedProvider());
  else keyStatus.hidden = true;
});

function showKeyStatus(key, provider) {
  const pattern = VALID_KEY_PATTERNS[provider];
  const isValid = pattern ? pattern.test(key) : key.length > 20;
  keyStatus.textContent = isValid
    ? `✓ Looks like a valid ${capitalize(provider)} key`
    : `⚠ Key format may not match ${capitalize(provider)}`;
  keyStatus.className = `key-status ${isValid ? "valid" : "invalid"}`;
  keyStatus.hidden    = false;
}

// ─── Save ─────────────────────────────────────────────────────────────────────

saveBtn.addEventListener("click", async () => {
  const provider = getSelectedProvider();
  const apiKey   = apiKeyInput.value.trim();
  const model    = modelInput.value.trim();

  if (!apiKey) {
    showSaveMsg("Please enter an API key.", true);
    apiKeyInput.focus();
    return;
  }

  saveBtn.disabled    = true;
  saveBtn.textContent = "Saving…";

  try {
    apiKeys[provider] = apiKey; // update memory cache
    await storageSet({ provider, model, [`apiKey_${provider}`]: apiKey });
    showSaveMsg("✓ Settings saved successfully!");
  } catch (err) {
    showSaveMsg("Failed to save. " + err.message, true);
  } finally {
    saveBtn.disabled    = false;
    saveBtn.textContent = "Save Settings";
  }
});

function showSaveMsg(msg, isError = false) {
  saveMsg.textContent = msg;
  saveMsg.className   = `save-msg${isError ? " error" : ""}`;
  saveMsg.hidden      = false;
  setTimeout(() => { saveMsg.hidden = true; }, 3500);
}

// ─── Cache ────────────────────────────────────────────────────────────────────

clearCacheBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "CLEAR_CACHE", payload: {} });
  cacheStatus.textContent = "✓ Cache cleared.";
  cacheStatus.hidden      = false;
  setTimeout(() => { cacheStatus.hidden = true; }, 2500);
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getSelectedProvider() {
  return document.querySelector('input[name="provider"]:checked')?.value || "anthropic";
}

function capitalize(str) {
  return str ? str[0].toUpperCase() + str.slice(1) : str;
}

function storageGet(defaults) {
  return new Promise(resolve => chrome.storage.sync.get(defaults, resolve));
}

function storageSet(data) {
  return new Promise(resolve => chrome.storage.sync.set(data, resolve));
}

// ─── Boot ─────────────────────────────────────────────────────────────────────
init();
