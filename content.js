/**
 * Content Script — AI Page Summarizer
 * Extracts readable content from the page and handles highlighting.
 * This script NEVER touches API keys or makes API calls.
 */

// ─── Message Listener ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "EXTRACT_CONTENT") {
    try {
      const extracted = extractPageContent();
      sendResponse({ ok: true, data: extracted });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
    return false;
  }

  if (message.type === "HIGHLIGHT_KEYWORDS") {
    try {
      highlightKeywords(message.keywords || []);
      sendResponse({ ok: true });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
    return false;
  }

  if (message.type === "CLEAR_HIGHLIGHTS") {
    clearHighlights();
    sendResponse({ ok: true });
    return false;
  }
});

// ─── Content Extractor ─────────────────────────────────────────────────────────

function extractPageContent() {
  const title = document.title || "";
  const url = window.location.href;

  // Try to find the main article content using heuristics
  const content = getReadableContent();
  const wordCount = content.split(/\s+/).filter(Boolean).length;

  return { title, url, content, wordCount };
}

function getReadableContent() {
  // Priority 1: Semantic article elements
  const articleCandidates = [
    "article",
    "[role='main']",
    "main",
    ".article-body",
    ".article-content",
    ".post-content",
    ".entry-content",
    ".content-body",
    "#article-body",
    "#main-content",
    ".story-body",
    ".story-content",
    ".post-body",
    ".news-content",
    ".blog-post",
    ".markdown-body", // GitHub
    ".readme",
    "#readme"
  ];

  for (const selector of articleCandidates) {
    const el = document.querySelector(selector);
    if (el) {
      const text = extractTextFromElement(el);
      if (text.length > 300) return text;
    }
  }

  // Priority 2: Score all block elements heuristically
  const scored = scoreElements();
  if (scored.length > 0) {
    return extractTextFromElement(scored[0]);
  }

  // Priority 3: Fallback to body, stripping nav/footer/aside
  return extractBodyFallback();
}

function scoreElements() {
  const candidates = Array.from(
    document.querySelectorAll("div, section, td")
  );

  const scored = candidates
    .map(el => ({ el, score: scoreElement(el) }))
    .filter(({ score }) => score > 20)
    .sort((a, b) => b.score - a.score);

  return scored.map(({ el }) => el);
}

function scoreElement(el) {
  let score = 0;

  const text = el.innerText || el.textContent || "";
  const wordCount = text.split(/\s+/).filter(Boolean).length;

  // Reward text density
  score += Math.min(wordCount, 300);

  // Reward paragraph tags
  score += el.querySelectorAll("p").length * 5;

  // Reward semantic children
  score += el.querySelectorAll("h1,h2,h3,h4").length * 3;
  score += el.querySelectorAll("blockquote,pre,code").length * 2;

  // Penalise navigation-like IDs/classes
  const id = (el.id || "").toLowerCase();
  const cls = (el.className || "").toLowerCase();
  const combined = `${id} ${cls}`;

  const negativeTerms = [
    "nav", "sidebar", "footer", "header", "comment", "ad",
    "advertisement", "menu", "widget", "social", "share",
    "related", "promo", "banner", "popup", "modal", "cookie"
  ];

  for (const term of negativeTerms) {
    if (combined.includes(term)) {
      score -= 50;
      break;
    }
  }

  // Penalise very short text
  if (wordCount < 50) score -= 30;

  return score;
}

function extractTextFromElement(el) {
  // Clone to avoid modifying the DOM
  const clone = el.cloneNode(true);

  // Remove noisy child elements
  const noiseSelectors = [
    "nav", "footer", "header", "aside", "form",
    "script", "style", "noscript", "iframe",
    "[aria-hidden='true']",
    ".ad", ".ads", ".advertisement", ".sidebar",
    ".social-share", ".related-posts", ".comments"
  ];

  for (const sel of noiseSelectors) {
    clone.querySelectorAll(sel).forEach(n => n.remove());
  }

  // Gather text with structure hints
  const parts = [];
  const walker = document.createTreeWalker(
    clone,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    null
  );

  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = node.tagName.toLowerCase();
      if (["h1","h2","h3","h4","h5","h6"].includes(tag)) {
        const headText = node.textContent.trim();
        if (headText) parts.push(`\n\n### ${headText}\n`);
      } else if (tag === "p") {
        const pText = node.textContent.trim();
        if (pText.length > 20) parts.push(`\n${pText}`);
      } else if (tag === "li") {
        const liText = node.textContent.trim();
        if (liText.length > 5) parts.push(`• ${liText}`);
      }
    }
  }

  const joined = parts.join(" ").replace(/\s{3,}/g, "\n\n").trim();
  return joined.length > 200 ? joined : (clone.innerText || clone.textContent || "").trim();
}

function extractBodyFallback() {
  const body = document.body.cloneNode(true);

  // Remove known noise
  ["nav","header","footer","aside","script","style","noscript","iframe"].forEach(tag => {
    body.querySelectorAll(tag).forEach(el => el.remove());
  });

  return (body.innerText || body.textContent || "").replace(/\s{3,}/g, "\n\n").trim();
}

// ─── Highlighting ──────────────────────────────────────────────────────────────

const HIGHLIGHT_ATTR = "data-aps-highlight";
const HIGHLIGHT_STYLE_ID = "aps-highlight-style";

function highlightKeywords(keywords) {
  // Inject CSS if not already done
  if (!document.getElementById(HIGHLIGHT_STYLE_ID)) {
    const style = document.createElement("style");
    style.id = HIGHLIGHT_STYLE_ID;
    style.textContent = `
      mark[${HIGHLIGHT_ATTR}] {
        background: linear-gradient(120deg, #f6d860 0%, #f6a623 100%);
        color: #1a1a1a;
        border-radius: 2px;
        padding: 1px 2px;
        font-style: inherit;
        font-weight: 600;
        cursor: default;
        transition: opacity 0.2s;
      }
      mark[${HIGHLIGHT_ATTR}]:hover {
        opacity: 0.85;
      }
    `;
    document.head.appendChild(style);
  }

  clearHighlights();

  if (!keywords || keywords.length === 0) return;

  // Escape keywords for regex
  const escaped = keywords.map(k =>
    k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  );
  const pattern = new RegExp(`\\b(${escaped.join("|")})\\b`, "gi");

  // Walk text nodes in body only (not script/style)
  walkTextNodes(document.body, node => {
    const text = node.textContent;
    if (!pattern.test(text)) return;
    pattern.lastIndex = 0;

    const frag = document.createDocumentFragment();
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(text)) !== null) {
      // Text before match
      if (match.index > lastIndex) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      // Highlighted match
      const mark = document.createElement("mark");
      mark.setAttribute(HIGHLIGHT_ATTR, "true");
      // Sanitize: use textContent, never innerHTML
      mark.textContent = match[0];
      frag.appendChild(mark);
      lastIndex = pattern.lastIndex;
    }

    // Remaining text
    if (lastIndex < text.length) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex)));
    }

    node.parentNode.replaceChild(frag, node);
  });
}

function clearHighlights() {
  document.querySelectorAll(`mark[${HIGHLIGHT_ATTR}]`).forEach(mark => {
    const parent = mark.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(mark.textContent), mark);
    parent.normalize();
  });
}

function walkTextNodes(root, callback) {
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName?.toLowerCase();
        if (["script","style","noscript","textarea","input","code","pre"].includes(tag)) {
          return NodeFilter.FILTER_REJECT;
        }
        if (parent.getAttribute(HIGHLIGHT_ATTR)) return NodeFilter.FILTER_REJECT;
        return node.textContent.trim().length > 0
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      }
    }
  );

  const nodes = [];
  let node;
  while ((node = walker.nextNode())) nodes.push(node);
  nodes.forEach(callback);
}
