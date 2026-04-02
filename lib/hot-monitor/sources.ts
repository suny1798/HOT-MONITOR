import { RawSignal, SourcePullResult } from "./types";

const HTTP_TIMEOUT_MS = 12000;
const SOURCE_HARD_TIMEOUT_MS = 15000;
const DEFAULT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/json,text/html,application/xhtml+xml",
};

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);

  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x2F;/g, "/")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeXmlEntities(input: string): string {
  return decodeHtmlEntities(input)
    .replace(/&apos;/g, "'")
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .trim();
}

function asAbsoluteUrl(base: string, maybeRelative: string): string {
  try {
    return new URL(maybeRelative, base).toString();
  } catch {
    return base;
  }
}

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function simplifyHostname(hostname: string): string {
  return hostname.replace(/^www\./, "");
}

function inferSiteLabel(rawUrl: string, source: RawSignal["source"]): string {
  const hostname = simplifyHostname(getHostname(rawUrl));

  if (hostname.includes("zhihu.com")) {
    return "知乎";
  }
  if (hostname.includes("weibo.com") || hostname.includes("weibo.cn")) {
    return "微博";
  }
  if (hostname.includes("bilibili.com") || hostname.includes("b23.tv")) {
    return "B站";
  }

  if (hostname.length > 0) {
    return hostname;
  }

  if (source === "weibo") {
    return "微博";
  }
  if (source === "bilibili") {
    return "B站";
  }
  if (source === "zhihu") {
    return "知乎";
  }

  return "未知来源";
}

function withSiteMeta(signal: RawSignal): RawSignal {
  const host = simplifyHostname(getHostname(signal.url));
  return {
    ...signal,
    siteHost: host,
    siteLabel: inferSiteLabel(signal.url, signal.source),
  };
}

function isSignal(item: RawSignal | null): item is RawSignal {
  return item !== null;
}

async function withHardTimeout<T>(promise: Promise<T>, sourceName: string): Promise<T> {
  return await Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      setTimeout(() => reject(new Error(`${sourceName} hard timeout after ${SOURCE_HARD_TIMEOUT_MS}ms`)), SOURCE_HARD_TIMEOUT_MS);
    }),
  ]);
}

async function getWeiboSignals(limit = 12): Promise<RawSignal[]> {
  const res = await fetchWithTimeout("https://weibo.cn/pub/?vt=4&pos=108", {
    headers: DEFAULT_HEADERS,
  });

  if (!res.ok) {
    throw new Error(`Weibo page failed: ${res.status}`);
  }

  const html = await res.text();
  const matches = [
    ...html.matchAll(/<a[^>]*href="([^"]*m\.weibo\.cn\/search\?[^"]+)"[^>]*>([\s\S]*?)<\/a>/g),
  ].slice(0, limit);

  const signals = matches
    .map((item, index) => {
      const rawUrl = decodeHtmlEntities(item[1]);
      const title = stripHtml(decodeHtmlEntities(item[2])).replace(/^#|#$/g, "").trim();

      if (!title) {
        return null;
      }

      const signal: RawSignal = {
        id: `wb-${index}-${title.slice(0, 16)}`,
        title,
        url: asAbsoluteUrl("https://m.weibo.cn", rawUrl),
        source: "weibo",
        score: 100 - index,
        publishedAt: new Date().toISOString(),
      };

      return withSiteMeta(signal);
    })
    .filter(isSignal);

  if (signals.length === 0) {
    throw new Error("Weibo page parsed but no hot items found");
  }

  return signals;
}

async function getBilibiliSignals(limit = 12): Promise<RawSignal[]> {
  const res = await fetchWithTimeout(`https://api.bilibili.com/x/web-interface/popular?pn=1&ps=${limit}`, {
    headers: {
      ...DEFAULT_HEADERS,
      Referer: "https://www.bilibili.com/",
    },
  });

  if (!res.ok) {
    throw new Error(`Bilibili API failed: ${res.status}`);
  }

  const payload = (await res.json()) as {
    code?: number;
    message?: string;
    data?: {
      list?: Array<{
        aid?: number;
        bvid?: string;
        title?: string;
        short_link_v2?: string;
        stat?: { view?: number };
        pubdate?: number;
      }>;
    };
  };

  if (payload.code !== 0) {
    throw new Error(`Bilibili API business error: ${payload.message ?? payload.code}`);
  }

  const signals = (payload.data?.list ?? [])
    .slice(0, limit)
    .map((item, index) => {
      const title = item.title?.trim();
      const id = item.bvid ?? String(item.aid ?? index);
      const url = item.short_link_v2 ?? (item.bvid ? `https://www.bilibili.com/video/${item.bvid}` : "https://www.bilibili.com/");

      if (!title) {
        return null;
      }

      const signal: RawSignal = {
        id: `bl-${id}`,
        title,
        url,
        source: "bilibili",
        publishedAt: item.pubdate ? new Date(item.pubdate * 1000).toISOString() : undefined,
      };

      if (typeof item.stat?.view === "number") {
        signal.score = item.stat.view;
      }

      return withSiteMeta(signal);
    })
    .filter(isSignal);

  if (signals.length === 0) {
    throw new Error("Bilibili page parsed but no hot items found");
  }

  return signals;
}

async function getZhihuSignals(limit = 12): Promise<RawSignal[]> {
  const res = await fetchWithTimeout(`https://www.zhihu.com/api/v4/creators/rank/hot?domain=0&period=day&limit=${limit}`, {
    headers: {
      ...DEFAULT_HEADERS,
      Referer: "https://www.zhihu.com/",
    },
  });

  if (!res.ok) {
    throw new Error(`Zhihu API failed: ${res.status}`);
  }

  const payload = (await res.json()) as {
    data?: Array<{
      question?: {
        id?: string;
        title?: string;
        url?: string;
        updated_time?: number;
      };
      reaction?: {
        new_pv?: number;
        pv?: number;
      };
    }>;
  };

  const signals = (payload.data ?? [])
    .slice(0, limit)
    .map((item, index) => {
      const question = item.question;
      const title = question?.title?.trim();
      const url = question?.url ? asAbsoluteUrl("https://www.zhihu.com", question.url) : "https://www.zhihu.com/";

      if (!title) {
        return null;
      }

      const signal: RawSignal = {
        id: `zh-${question?.id ?? index}`,
        title,
        url,
        source: "zhihu",
        publishedAt: question?.updated_time ? new Date(question.updated_time * 1000).toISOString() : new Date().toISOString(),
      };

      if (typeof item.reaction?.new_pv === "number") {
        signal.score = item.reaction.new_pv;
      } else if (typeof item.reaction?.pv === "number") {
        signal.score = item.reaction.pv;
      }

      return withSiteMeta(signal);
    })
    .filter(isSignal);

  if (signals.length === 0) {
    throw new Error("Zhihu page parsed but no hot items found");
  }

  return signals;
}

function normalizeSearchKeywords(monitorKeywords: string[]): string[] {
  const normalized = monitorKeywords
    .map((item) => item.trim())
    .filter(Boolean);

  if (normalized.length > 0) {
    return normalized.slice(0, 12);
  }

  return ["AI", "大模型", "人工智能"];
}

function parseRssItems(xml: string, limit: number, idPrefix: string): RawSignal[] {
  const itemMatches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, limit);

  return itemMatches
    .map((match, index) => {
      const itemXml = match[1];
      const titleMatch = itemXml.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = itemXml.match(/<link>([\s\S]*?)<\/link>/);
      const pubDateMatch = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/);

      if (!titleMatch || !linkMatch) {
        return null;
      }

      const title = decodeXmlEntities(titleMatch[1]);
      const url = decodeXmlEntities(linkMatch[1]);

      if (!title || !url) {
        return null;
      }

      const signal: RawSignal = {
        id: `${idPrefix}-${index}-${title.slice(0, 16)}`,
        title,
        url,
        source: "search",
      };

      if (pubDateMatch?.[1]) {
        const ts = Date.parse(decodeXmlEntities(pubDateMatch[1]));
        if (!Number.isNaN(ts)) {
          signal.publishedAt = new Date(ts).toISOString();
        }
      }

      if (!signal.publishedAt) {
        signal.publishedAt = new Date().toISOString();
      }

      signal.score = 90 - index;
      return withSiteMeta(signal);
    })
    .filter(isSignal);
}

async function getBingSearchSignals(limit = 12, monitorKeywords: string[] = []): Promise<RawSignal[]> {
  const keywords = normalizeSearchKeywords(monitorKeywords);
  const maxPerDomain = 3;
  const perKeywordLimit = monitorKeywords.length > 0 ? 8 : 5;
  const perKeywordPromises = keywords.map(async (keyword, index) => {
    const query = encodeURIComponent(keyword);
    const rssUrl = `https://www.bing.com/search?q=${query}&format=rss&setlang=zh-cn`;
    const res = await fetchWithTimeout(rssUrl, {
      headers: {
        ...DEFAULT_HEADERS,
        Referer: "https://www.bing.com/search",
      },
    });

    if (!res.ok) {
      throw new Error(`keyword ${keyword} HTTP ${res.status}`);
    }

    const xml = await res.text();
    const parsed = parseRssItems(xml, perKeywordLimit, `se-bing-${index}`);
    if (parsed.length === 0) {
      throw new Error(`keyword ${keyword} parsed but no items`);
    }

    return parsed.map((item, resultIndex) => ({
      ...item,
      id: `se-bing-${index}-${resultIndex}-${keyword}`,
      score: item.score ?? Math.max(1, 95 - index * 5 - resultIndex),
    } as RawSignal));
  });

  const settled = await Promise.allSettled(perKeywordPromises);
  const warnings: string[] = [];
  const merged: RawSignal[] = [];

  settled.forEach((result, idx) => {
    if (result.status === "fulfilled") {
      merged.push(...result.value);
    } else {
      warnings.push(`${keywords[idx]}: ${result.reason}`);
    }
  });

  const totalLimit = monitorKeywords.length > 0 ? Math.max(limit, keywords.length * perKeywordLimit) : limit;
  const deduped = Array.from(new Map(merged.map((item) => [item.url, item])).values());
  const domainCounter = new Map<string, number>();
  const diversified: RawSignal[] = [];

  for (const item of deduped) {
    const key = item.siteHost && item.siteHost.length > 0 ? item.siteHost : "unknown";
    const count = domainCounter.get(key) ?? 0;
    if (count >= maxPerDomain) {
      continue;
    }

    domainCounter.set(key, count + 1);
    diversified.push(item);

    if (diversified.length >= totalLimit) {
      break;
    }
  }

  if (diversified.length === 0) {
    throw new Error(`Bing per-keyword search failed. ${warnings.join(" | ")}`);
  }

  return diversified;
}

async function getSearchEngineSignals(limit = 12, monitorKeywords: string[] = []): Promise<RawSignal[]> {
  return await withHardTimeout(getBingSearchSignals(limit, monitorKeywords), "SearchEngine-Bing");
}

export async function pullSignals(options?: { monitorKeywords?: string[] }): Promise<SourcePullResult> {
  const monitorKeywords = options?.monitorKeywords ?? [];
  const searchLimit = monitorKeywords.length > 0 ? Math.min(120, Math.max(24, monitorKeywords.length * 8)) : 12;
  const warnings: string[] = [];
  const [weiboResult, bilibiliResult, zhihuResult, searchResult] = await Promise.allSettled([
    withHardTimeout(getWeiboSignals(), "Weibo"),
    withHardTimeout(getBilibiliSignals(), "Bilibili"),
    withHardTimeout(getZhihuSignals(), "Zhihu"),
    withHardTimeout(getSearchEngineSignals(searchLimit, monitorKeywords), "SearchEngine"),
  ]);

  const all: RawSignal[] = [];

  if (weiboResult.status === "fulfilled") {
    all.push(...weiboResult.value);
  } else {
    warnings.push(`Weibo unavailable: ${weiboResult.reason}`);
  }

  if (bilibiliResult.status === "fulfilled") {
    all.push(...bilibiliResult.value);
  } else {
    warnings.push(`Bilibili unavailable: ${bilibiliResult.reason}`);
  }

  if (zhihuResult.status === "fulfilled") {
    all.push(...zhihuResult.value);
  } else {
    warnings.push(`Zhihu unavailable: ${zhihuResult.reason}`);
  }

  if (searchResult.status === "fulfilled") {
    all.push(...searchResult.value);
  } else {
    warnings.push(`SearchEngine unavailable: ${searchResult.reason}`);
  }

  return {
    signals: all,
    warnings,
  };
}
