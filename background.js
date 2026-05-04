/**
 * Background Service Worker — AI Page Summarizer
 * Handles AI API calls, caching, and message routing.
 * API keys are NEVER exposed to content scripts or popup JS directly.
 */

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

// ─── Message Router ───────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "SUMMARIZE") {
    handleSummarize(message.payload)
      .then(result => sendResponse({ ok: true, data: result }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true; // keep channel open for async response
  }

  if (message.type === "CLEAR_CACHE") {
    clearCache(message.payload?.url)
      .then(() => sendResponse({ ok: true }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "HIGHLIGHT") {
    // Forward highlight command to active tab's content script
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.sendMessage(tabs[0].id, {
          type: "HIGHLIGHT_KEYWORDS",
          keywords: message.keywords
        });
      }
    });
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "CLEAR_HIGHLIGHTS") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.sendMessage(tabs[0].id, { type: "CLEAR_HIGHLIGHTS" });
      }
    });
    sendResponse({ ok: true });
    return false;
  }
});

// ─── Core Summarize Handler ────────────────────────────────────────────────────

async function handleSummarize({ url, content, title, mode }) {
  // 1. Check cache
  const cached = await getCached(url);
  if (cached && cached.mode === mode) {
    return { ...cached, fromCache: true };
  }

  // 2. Load settings
  const settings = await getSettings();
  if (!settings.apiKey) {
    throw new Error("NO_API_KEY");
  }

  // 3. Build prompt
  const prompt = buildPrompt(title, content, mode);

  // 4. Call AI provider
  const raw = await callAI(settings, prompt);

  // 5. Parse response
  const summary = parseResponse(raw);

  // 6. Store in cache
  const result = { ...summary, mode, cachedAt: Date.now(), fromCache: false };
  await setCached(url, result);

  return result;
}

// ─── Prompt Builder ────────────────────────────────────────────────────────────

function buildPrompt(title, content, mode) {
  const wordCount = content.split(/\s+/).filter(Boolean).length;
  const readingTime = Math.ceil(wordCount / 238); // avg 238 wpm

  const modeInstructions = {
    full: `Provide a comprehensive summary with 5–8 bullet points, 3–5 key insights, and notable quotes.`,
    brief: `Provide a brief summary with exactly 3 bullet points and 2 key insights.`,
    technical: `Focus on technical details, methodologies, data points, and conclusions. Include 5–7 bullet points and 3 key insights for a technical audience.`
  }[mode] || modeInstructions.full;

  return `You are a precise, intelligent content summarizer. Analyze the following webpage content and produce a structured summary.

Page Title: ${title}
Word Count: ${wordCount} words
Estimated Reading Time: ${readingTime} minute${readingTime !== 1 ? 's' : ''}

${modeInstructions}

Respond ONLY with valid JSON in exactly this structure:
{
  "summary": ["bullet point 1", "bullet point 2", ...],
  "insights": ["insight 1", "insight 2", ...],
  "keywords": ["keyword1", "keyword2", "keyword3", "keyword4", "keyword5"],
  "readingTime": ${readingTime},
  "wordCount": ${wordCount},
  "sentiment": "positive|neutral|negative|mixed",
  "category": "one short category label like 'Technology', 'Politics', 'Science', etc."
}

Do not include markdown fences, explanation, or any text outside the JSON object.

CONTENT TO SUMMARIZE:
${content.slice(0, 12000)}`;
}

// ─── AI Provider Router ────────────────────────────────────────────────────────

async function callAI(settings, prompt) {
  const { provider, apiKey, model } = settings;

  switch (provider) {
    case "anthropic":
      return callAnthropic(apiKey, model || "claude-opus-4-5", prompt);
    case "openai":
      return callOpenAI(apiKey, model || "gpt-4o-mini", prompt);
    case "gemini":
      return callGemini(apiKey, model || "gemini-1.5-flash", prompt);
    case "groq":
      return callGroq(apiKey, model || "llama-3.1-8b-instant", prompt);
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

async function callAnthropic(apiKey, model, prompt) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify({
      model,
      max_tokens: 1500,
      messages: [{ role: "user", content: prompt }]
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Anthropic API error: ${response.status}`);
  }

  const data = await response.json();
  return data.content?.[0]?.text || "";
}

async function callOpenAI(apiKey, model, prompt) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      max_tokens: 1500,
      messages: [{ role: "user", content: prompt }]
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error?.message || `OpenAI API error: ${response.status}`);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content || "";
}

async function callGemini(apiKey, model, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 1500 }
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Gemini API error: ${response.status}`);
  }

  const data = await response.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || "";
}

async function callGroq(apiKey, model, prompt) {
  // Groq uses an OpenAI-compatible API — same request/response shape
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      max_tokens: 1500,
      messages: [{ role: "user", content: prompt }]
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Groq API error: ${response.status}`);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content || "";
}

// ─── Response Parser ───────────────────────────────────────────────────────────

function parseResponse(raw) {
  // Strip any accidental markdown fences
  const cleaned = raw.replace(/^```(?:json)?\n?/m, "").replace(/\n?```$/m, "").trim();

  try {
    const parsed = JSON.parse(cleaned);
    return {
      summary: Array.isArray(parsed.summary) ? parsed.summary : [],
      insights: Array.isArray(parsed.insights) ? parsed.insights : [],
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords : [],
      readingTime: typeof parsed.readingTime === "number" ? parsed.readingTime : 0,
      wordCount: typeof parsed.wordCount === "number" ? parsed.wordCount : 0,
      sentiment: typeof parsed.sentiment === "string" ? parsed.sentiment : "neutral",
      category: typeof parsed.category === "string" ? parsed.category : "General"
    };
  } catch {
    // Fallback: treat raw as a plain text summary
    const lines = cleaned.split("\n").filter(l => l.trim().startsWith("-") || l.trim().startsWith("•"));
    return {
      summary: lines.length > 0 ? lines.map(l => l.replace(/^[-•]\s*/, "")) : [cleaned.slice(0, 400)],
      insights: [],
      keywords: [],
      readingTime: 0,
      wordCount: 0,
      sentiment: "neutral",
      category: "General"
    };
  }
}

// ─── Storage Helpers ───────────────────────────────────────────────────────────

async function getSettings() {
  return new Promise(resolve => {
    chrome.storage.sync.get({ provider: "anthropic", model: "" }, data => {
      const provider = data.provider || "anthropic";
      // Each provider stores its own key as apiKey_<provider>
      chrome.storage.sync.get({ [`apiKey_${provider}`]: "" }, keyData => {
        resolve({
          provider,
          apiKey: keyData[`apiKey_${provider}`] || "",
          model: data.model || ""
        });
      });
    });
  });
}

async function getCached(url) {
  return new Promise(resolve => {
    const key = `cache_${url}`;
    chrome.storage.local.get(key, result => {
      const entry = result[key];
      if (!entry) return resolve(null);
      if (Date.now() - entry.cachedAt > CACHE_TTL_MS) {
        chrome.storage.local.remove(key);
        return resolve(null);
      }
      resolve(entry);
    });
  });
}

async function setCached(url, data) {
  return new Promise(resolve => {
    const key = `cache_${url}`;
    chrome.storage.local.set({ [key]: data }, resolve);
  });
}

async function clearCache(url) {
  return new Promise(resolve => {
    if (url) {
      chrome.storage.local.remove(`cache_${url}`, resolve);
    } else {
      chrome.storage.local.clear(resolve);
    }
  });
}
