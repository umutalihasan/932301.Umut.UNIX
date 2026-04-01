const { JSDOM } = require("jsdom");
const { Readability } = require("@mozilla/readability");

function readMeta(doc, names) {
  for (const name of names) {
    const element =
      doc.querySelector(`meta[property="${name}"]`) ||
      doc.querySelector(`meta[name="${name}"]`);

    if (element && element.getAttribute("content")) {
      return element.getAttribute("content").trim();
    }
  }

  return null;
}

function readCanonical(doc) {
  const link = doc.querySelector('link[rel="canonical"]');
  const href = link && link.getAttribute("href");
  return href ? href.trim() : null;
}

function readKeywords(doc) {
  const raw = readMeta(doc, ["keywords", "news_keywords"]);
  if (!raw) return [];

  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 30);
}

function readPublishedAt(doc) {
  const raw = readMeta(doc, [
    "article:published_time",
    "og:published_time",
    "pubdate",
    "publishdate",
    "timestamp",
    "date",
    "dc.date",
    "dc.date.issued",
  ]);

  if (!raw) return null;

  const value = new Date(raw);
  return Number.isFinite(value.getTime()) ? value.toISOString() : null;
}

function readLanguage(doc) {
  const htmlLanguage =
    doc.documentElement && doc.documentElement.getAttribute("lang");

  if (htmlLanguage) {
    return htmlLanguage.trim();
  }

  const metaLanguage = readMeta(doc, ["og:locale", "content-language"]);
  return metaLanguage ? metaLanguage.trim() : null;
}

function normalizeText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

let extractusModule = null;

async function tryExtractus(url, html) {
  try {
    if (!extractusModule) {
      extractusModule = await import("@extractus/article-extractor");
    }

    const extract =
      extractusModule.extract ||
      extractusModule.default?.extract ||
      extractusModule.default;

    if (typeof extract !== "function") {
      return null;
    }

    const article = await extract(url, { html });
    if (!article) {
      return null;
    }

    return {
      title: article.title || null,
      author: article.author || null,
      text: article.content
        ? normalizeText(article.content)
        : article.text
          ? normalizeText(article.text)
          : null,
      published_at: article.published
        ? new Date(article.published).toISOString()
        : null,
      language: article.lang || null,
      tags: Array.isArray(article.tags) ? article.tags : [],
      canonical_url: article.url || null,
    };
  } catch {
    return null;
  }
}

async function extractArticle(url, html) {
  const extractusResult = await tryExtractus(url, html);

  const dom = new JSDOM(html, { url });
  const doc = dom.window.document;

  const readability = new Readability(doc);
  const readable = readability.parse();

  const canonicalUrl =
    extractusResult?.canonical_url ||
    readCanonical(doc);

  const title =
    extractusResult?.title ||
    readable?.title ||
    readMeta(doc, ["og:title", "twitter:title"]) ||
    null;

  const author =
    extractusResult?.author ||
    readable?.byline ||
    readMeta(doc, ["author", "article:author", "dc.creator"]) ||
    null;

  const language =
    extractusResult?.language ||
    readable?.lang ||
    readLanguage(doc) ||
    null;

  const text =
    extractusResult?.text ||
    (readable?.textContent ? normalizeText(readable.textContent) : null) ||
    null;

  const publishedAt =
    extractusResult?.published_at ||
    readPublishedAt(doc) ||
    null;

  const tags =
    (extractusResult?.tags && extractusResult.tags.length > 0
      ? extractusResult.tags
      : readKeywords(doc)) || [];

  return {
    canonical_url: canonicalUrl,
    title,
    author,
    language,
    text,
    published_at: publishedAt,
    tags,
  };
}

module.exports = { extractArticle };
