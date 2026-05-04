# LENS.AI — AI Page Summarizer

> A Manifest V3 Chrome Extension that extracts content from any webpage and generates structured AI-powered summaries with bullet points, key insights, reading time, and keyword highlighting.

---

## Demo

![LENS.AI Popup Preview](icons/icon128.png)

The extension opens as a compact popup, extracts readable content from the current page, and returns a structured summary within seconds — without ever exposing your API key to page scripts.

---

## Features

- **One-click summarization** of any article, blog post, or documentation page
- **Three summary modes**: Full, Brief (3 bullets), Technical
- **Structured output**: bullet-point summary, key insights, keywords, reading time, word count, sentiment
- **Keyword highlighting** — marks important terms on the page itself
- **Multi-provider support**: Anthropic Claude, OpenAI GPT, Google Gemini
- **30-minute caching** per URL to prevent redundant API calls
- **Dark / light theme** toggle
- **Copy to clipboard** with one click
- Graceful error handling with retry support
- Clean, accessible UI with keyboard navigation and visible focus states

---

## Architecture

```
ai-page-summarizer/
├── manifest.json          # MV3 extension manifest
├── background.js          # Service worker: AI calls, caching, message routing
├── content.js             # Content script: page extraction + highlighting
├── popup.html             # Extension popup UI shell
├── popup.js               # Popup logic & state machine
├── popup.css              # Popup styles (dark/light)
├── options.html           # Settings page
├── options.js             # Settings logic
├── options.css            # Settings styles
└── icons/                 # Extension icons (16, 32, 48, 128px)
```

### Message Flow

```
[User clicks popup]
      │
      ▼
[popup.js] ──EXTRACT_CONTENT──▶ [content.js]
      │                              │
      │◀──── extracted text ─────────┘
      │
      ▼
[popup.js] ──SUMMARIZE──▶ [background.js]
                                │
                         Check cache (chrome.storage.local)
                                │
                         If miss → call AI API
                                │
                         Parse response JSON
                                │
                         Cache result (30 min TTL)
                                │
      [popup.js] ◀─── summary data ──┘
      │
      ▼
[Render summary in popup]
      │
[Optional: HIGHLIGHT_KEYWORDS ──▶ content.js]
```

---

## Security Decisions

| Concern | Decision |
|---|---|
| **API key storage** | `chrome.storage.sync` — Chrome encrypts at rest, syncs across devices, inaccessible to page scripts |
| **API key exposure** | Keys only read in `background.js` (service worker). Never passed to content scripts or popup scripts |
| **XSS prevention** | All AI response text inserted via `textContent` only — never `innerHTML`. DOM manipulation in content.js uses `document.createElement` |
| **Highlight injection** | Keywords highlighted using DOM text node walking; `textContent` assignment on `<mark>` elements — no eval, no innerHTML with dynamic strings |
| **Message validation** | Background script validates message `type` field before processing; ignores unknown types |
| **Permissions** | Minimal: `storage`, `activeTab`, `scripting` only. No `<all_urls>` host permission for page access — uses `activeTab` which is granted on-click only |
| **No telemetry** | Zero analytics, zero phone-home behaviour |

---

## AI Integration

The extension supports three AI providers, all routed through the **background service worker**:

### Anthropic Claude (Default)
- Endpoint: `https://api.anthropic.com/v1/messages`
- Default model: `claude-opus-4-5`
- Authentication: `x-api-key` header

### OpenAI GPT
- Endpoint: `https://api.openai.com/v1/chat/completions`
- Default model: `gpt-4o-mini`
- Authentication: `Authorization: Bearer` header

### Google Gemini
- Endpoint: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- Default model: `gemini-1.5-flash`
- Authentication: URL query parameter `?key=`

### Groq
- Endpoint: `https://api.groq.com/openai/v1/chat/completions`
- Default model: `llama-3.1-8b-instant`
- Authentication: URL query parameter `?key=`

All providers receive the same structured prompt requesting a JSON response with `summary`, `insights`, `keywords`, `readingTime`, `wordCount`, `sentiment`, and `category` fields.

---

## Content Extraction

The content script uses a **layered heuristic approach** to find the most relevant text:

1. **Semantic selectors** — looks for `article`, `[role='main']`, `main`, and common CMS class names (`.article-body`, `.entry-content`, `.markdown-body`, etc.)
2. **Heuristic scoring** — scores `div`/`section` elements by text density, paragraph count, heading presence; penalises navigation/sidebar/ad-labelled elements
3. **Body fallback** — strips `nav`, `header`, `footer`, `aside`, `script`, `style` elements, then returns remaining text

Navigation, ads, sidebars, comments, and social share widgets are filtered before sending content to the AI.

---

## Trade-offs

| Decision | Trade-off |
|---|---|
| No bundler (Webpack/Vite) | Simpler install, but no npm packages (e.g., Mozilla Readability). Custom extraction instead |
| `chrome.storage.sync` for API key | Syncs across Chrome profiles — convenient, but means key goes through Google's sync infrastructure |
| 30-minute cache TTL | Saves API costs on revisits; may serve stale summaries for fast-updating pages |
| JSON-only AI response | Structured output is reliable but requires a fallback parser for models that add preamble |
| `activeTab` permission | More private than `<all_urls>`, but content script injection needs a fallback on some pages |
| Client-side API calls | No backend needed — simpler deployment, but user supplies their own API key |

---

## Setup Instructions

### 1. Download the Extension

Clone or download this repository:

```bash
git clone https://github.com/your-username/ai-page-summarizer.git
# or download and unzip the ZIP file
```

### 2. Get an API Key

Choose one provider and get a key:

- **Anthropic Claude** → https://console.anthropic.com/settings/keys
- **OpenAI GPT** → https://platform.openai.com/api-keys  
- **Google Gemini** → https://aistudio.google.com/app/apikey
- **OpenAI Groq** → https://console.groq.com/keys

### 3. Load into Chrome

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable **Developer mode** (toggle in the top-right corner)
3. Click **"Load unpacked"**
4. Select the `ai-page-summarizer/` folder

The LENS.AI icon will appear in your Chrome toolbar (you may need to pin it from the extensions puzzle icon).

### 4. Configure Your API Key

1. Click the LENS.AI icon in the toolbar
2. Click the **⚙ Settings** icon (top-right of popup), or right-click the icon and select "Options"
3. Select your AI provider
4. Paste your API key
5. Click **Save Settings**

### 5. Summarize a Page

1. Navigate to any article, blog post, or documentation page
2. Click the LENS.AI icon
3. Choose a summary mode (Full / Brief / Technical)
4. Click **Summarize**
5. View the summary, toggle keyword highlighting, or copy the result

---

## Development Notes

### Adding a New Provider

1. Add a new case to `callAI()` in `background.js`
2. Implement the provider function following the pattern of `callAnthropic`/`callOpenAI`
3. Add the provider's API host to `host_permissions` in `manifest.json`
4. Add the option card in `options.html`
5. Add the key link and default model in `options.js`

### Running Without a Real API Key (Testing)

To test the UI without API costs, you can temporarily modify `background.js` to return mock data from `handleSummarize()`:

```js
// In handleSummarize(), add at the top:
return {
  summary: ["This is a mock summary bullet point.", "Another point."],
  insights: ["Mock insight one.", "Mock insight two."],
  keywords: ["chrome", "extension", "ai", "summary"],
  readingTime: 5,
  wordCount: 1200,
  sentiment: "neutral",
  category: "Technology",
  fromCache: false
};
```

---

## Permissions Explained

| Permission | Why                                                              |
|---|------------------------------------------------------------------|
| `storage` | Store API key (sync) and cached summaries (local)                |
| `activeTab` | Read the current tab's URL/title; inject content script on click |
| `scripting` | Re-inject content script if it wasn't already loaded             |
| `https://api.anthropic.com/*` | Background requests to Anthropic API                             |
| `https://api.openai.com/*` | Background requests to OpenAI API                                |
| `https://generativelanguage.googleapis.com/*` | Background requests to Gemini API                                |
| `https://api.groq.com/*` | Background requests to Groq API                                  |


---

## License

MIT License — free to use, modify, and distribute.