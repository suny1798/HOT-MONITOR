import { analyzeSignalsWithOpenRouter } from "./openrouter";
import { pullSignals } from "./sources";
import { HotspotSnapshot, NotificationItem } from "./types";

const AUTO_REFRESH_MS = 30 * 60 * 1000;
const DEFAULT_RETRY_KEYWORDS = ["ai", "人工智能", "大模型", "llm", "deepseek", "qwen", "gpt", "claude"];

const cache = {
  lastTitles: new Set<string>(),
  lastGeneratedAt: "",
  lastSnapshot: null as HotspotSnapshot | null,
  lastNotifications: [] as NotificationItem[],
  lastSourceWarnings: [] as string[],
  lastKeywordKey: "",
};

function normalizeKeywords(keywords: string[]): string[] {
  return Array.from(
    new Set(
      keywords
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => item.toLowerCase()),
    ),
  ).slice(0, 8);
}

function buildKeywordKey(keywords: string[]): string {
  return normalizeKeywords(keywords).join("|");
}

function buildNotifications(snapshot: HotspotSnapshot): NotificationItem[] {
  return snapshot.hotspots
    .filter((item) => item.trend === "new" || item.trend === "rising")
    .slice(0, 3)
    .map((item) => ({
      id: `${snapshot.generatedAt}-${item.id}`,
      title: item.title,
      trend: item.trend,
      createdAt: snapshot.generatedAt,
    }));
}

export async function generateHotspotSnapshot(options?: {
  force?: boolean;
  monitorKeywords?: string[];
}): Promise<{
  snapshot: HotspotSnapshot;
  notifications: NotificationItem[];
  sourceWarnings: string[];
}> {
  const force = options?.force ?? false;
  const monitorKeywords = normalizeKeywords(options?.monitorKeywords ?? []);
  const keywordKey = buildKeywordKey(monitorKeywords);
  const generatedAtMs = cache.lastGeneratedAt ? new Date(cache.lastGeneratedAt).getTime() : 0;
  const cacheValid =
    Boolean(cache.lastSnapshot) &&
    Date.now() - generatedAtMs < AUTO_REFRESH_MS &&
    cache.lastKeywordKey === keywordKey;

  if (!force && cacheValid && cache.lastSnapshot) {
    return {
      snapshot: cache.lastSnapshot,
      notifications: cache.lastNotifications,
      sourceWarnings: cache.lastSourceWarnings,
    };
  }

  const sourceResult = await pullSignals({ monitorKeywords });

  if (sourceResult.signals.length === 0) {
    const snapshot: HotspotSnapshot = {
      generatedAt: new Date().toISOString(),
      hotspots: [],
      model: process.env.OPENROUTER_MODEL ?? "qwen/qwen3.6-plus-preview:free",
      warning: "所有数据源暂时不可用，暂无可供 OpenRouter 处理的信号。",
    };

    cache.lastTitles = new Set(snapshot.hotspots.map((item) => item.title));
    cache.lastGeneratedAt = snapshot.generatedAt;
    cache.lastSnapshot = snapshot;
    cache.lastNotifications = [];
    cache.lastSourceWarnings = sourceResult.warnings;
    cache.lastKeywordKey = keywordKey;

    return {
      snapshot,
      notifications: [],
      sourceWarnings: sourceResult.warnings,
    };
  }

  let aiResult = await analyzeSignalsWithOpenRouter(sourceResult.signals, cache.lastTitles, monitorKeywords);

  if (monitorKeywords.length === 0 && aiResult.hotspots.length === 0) {
    aiResult = await analyzeSignalsWithOpenRouter(sourceResult.signals, cache.lastTitles, DEFAULT_RETRY_KEYWORDS);
  }

  const snapshotWarning = monitorKeywords.length > 0
    ? aiResult.warning
    : aiResult.hotspots.length > 0
      ? undefined
      : "当前未识别到 AI / 大模型 / 人工智能 相关热点，请稍后重试或添加关键词。";

  const snapshot: HotspotSnapshot = {
    generatedAt: new Date().toISOString(),
    hotspots: aiResult.hotspots,
    model: aiResult.model,
    warning: snapshotWarning,
  };

  cache.lastTitles = new Set(snapshot.hotspots.map((item) => item.title));
  cache.lastGeneratedAt = snapshot.generatedAt;
  cache.lastSnapshot = snapshot;
  cache.lastNotifications = buildNotifications(snapshot);
  cache.lastSourceWarnings = sourceResult.warnings;
  cache.lastKeywordKey = keywordKey;

  return {
    snapshot,
    notifications: cache.lastNotifications,
    sourceWarnings: sourceResult.warnings,
  };
}
