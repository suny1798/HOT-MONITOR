import { z } from "zod";
import { Hotspot, RawSignal } from "./types";

const DEFAULT_MODEL = "qwen/qwen3.6-plus-preview:free";
const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_TIMEOUT_MS = 15000;
const OPENROUTER_HARD_TIMEOUT_MS = 18000;
const OPENROUTER_MAX_RETRIES = 2;
const DEFAULT_MONITOR_KEYWORDS = ["ai", "人工智能", "大模型", "llm", "model", "agent", "deepseek", "qwen", "gpt", "claude"];

const aiOutputSchema = z.object({
  hotspots: z
    .array(
      z.object({
        title: z.string().min(5),
        summary: z.string().min(10),
        reason: z.string().min(10),
        keywords: z.array(z.string()).min(2).max(6),
        sourceRefs: z.array(z.string()).min(1).max(4),
        score: z.number().min(0).max(100),
        url: z.string().url(),
      }),
    )
    .min(1)
    .max(30),
});

function normalizeContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }

        if (typeof part === "object" && part !== null && "text" in part) {
          const text = (part as { text?: unknown }).text;
          return typeof text === "string" ? text : "";
        }

        return "";
      })
      .join("\n");
  }

  return "";
}

function extractJson(content: string): string {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end < 0 || end <= start) {
    throw new Error("No JSON object in model output");
  }
  return content.slice(start, end + 1);
}

function normalizeKeyword(term: string): string {
  return term.trim().toLowerCase();
}

function getActiveKeywords(monitorKeywords: string[]): string[] {
  const base = monitorKeywords.length > 0 ? monitorKeywords : DEFAULT_MONITOR_KEYWORDS;
  return Array.from(new Set(base.map(normalizeKeyword).filter(Boolean)));
}

function textMatchesKeywords(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((keyword) => lower.includes(keyword));
}

function filterSignalsByKeywords(signals: RawSignal[], keywords: string[]): RawSignal[] {
  return signals.filter((signal) => textMatchesKeywords(`${signal.title} ${signal.url}`, keywords));
}

function filterHotspotsByKeywords(hotspots: Hotspot[], keywords: string[]): Hotspot[] {
  return hotspots.filter((hotspot) => {
    const mergeText = `${hotspot.title} ${hotspot.summary} ${hotspot.keywords.join(" ")}`;
    return textMatchesKeywords(mergeText, keywords);
  });
}

function mapSourceNameToLabel(source: RawSignal["source"]): string {
  if (source === "weibo") {
    return "微博";
  }
  if (source === "bilibili") {
    return "B站";
  }
  if (source === "zhihu") {
    return "知乎";
  }
  return "搜索引擎";
}

function resolveSignalSourceLabel(signal: RawSignal): string {
  const siteLabel = signal.siteLabel?.trim();
  if (siteLabel) {
    return siteLabel;
  }
  return mapSourceNameToLabel(signal.source);
}

function inferSourceRefs(item: { title: string; url: string; sourceRefs: string[] }, signals: RawSignal[]): string[] {
  const directUrlMatch = signals.filter((signal) => signal.url === item.url);
  if (directUrlMatch.length > 0) {
    return Array.from(new Set(directUrlMatch.map((signal) => resolveSignalSourceLabel(signal))));
  }

  const lowerTitle = item.title.toLowerCase();
  const titleMatch = signals.filter((signal) => signal.title.toLowerCase().includes(lowerTitle) || lowerTitle.includes(signal.title.toLowerCase()));
  if (titleMatch.length > 0) {
    return Array.from(new Set(titleMatch.map((signal) => resolveSignalSourceLabel(signal))));
  }

  if (Array.isArray(item.sourceRefs) && item.sourceRefs.length > 0) {
    return item.sourceRefs.map((ref) => ref.trim()).filter(Boolean);
  }

  return ["未知来源"];
}

function dedupeHotspotsByUrl(hotspots: Hotspot[]): Hotspot[] {
  return Array.from(new Map(hotspots.map((item) => [item.url, item])).values());
}

function emptyResult(model: string, warning: string): { hotspots: Hotspot[]; model: string; warning: string } {
  return {
    hotspots: [],
    model,
    warning,
  };
}

function normalizeKeywordsForDisplay(keywords: string[]): string[] {
  return keywords
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 4);
}

function buildFallbackHotspotsFromSignals(
  signals: RawSignal[],
  previousTitles: Set<string>,
  activeKeywords: string[],
  keywordMode: boolean,
): Hotspot[] {
  const dedupedSignals = Array.from(new Map(signals.map((item) => [item.url, item])).values());
  const sortedSignals = dedupedSignals
    .slice()
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const maxItems = keywordMode ? 12 : 6;

  return sortedSignals.slice(0, maxItems).map((signal, index) => {
    const trend = previousTitles.has(signal.title) ? "rising" : "new";
    const lowerTitle = signal.title.toLowerCase();
    const matchedKeywords = activeKeywords.filter((keyword) => lowerTitle.includes(keyword)).slice(0, 4);
    const finalKeywords = matchedKeywords.length > 0
      ? normalizeKeywordsForDisplay(matchedKeywords)
      : normalizeKeywordsForDisplay(activeKeywords.slice(0, 2));

    return {
      id: `fallback-${index}-${signal.id}`,
      title: signal.title,
      summary: `来自${resolveSignalSourceLabel(signal)}的实时热点信号，OpenRouter 本次解析失败，先返回原始热点供你快速跟进。`,
      reason: "当前热点已通过多源抓取命中，先按原始信号展示，待下轮 OpenRouter 解析恢复后会自动替换为 AI 精炼结论。",
      keywords: finalKeywords.length > 0 ? finalKeywords : ["热点"],
      sourceRefs: [resolveSignalSourceLabel(signal)],
      trend,
      score: Math.min(100, Math.max(1, signal.score ?? 60)),
      url: signal.url,
    } satisfies Hotspot;
  });
}

async function requestOpenRouterJson(apiKey: string, model: string, messages: Array<{ role: string; content: string }>) {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= OPENROUTER_MAX_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OPENROUTER_TIMEOUT_MS);

    try {
      const response = await Promise.race([
        fetch(OPENROUTER_ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://localhost:3000",
            "X-Title": "hot-monitor",
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            response_format: { type: "json_object" },
            messages,
          }),
          cache: "no-store",
          signal: controller.signal,
        }),
        new Promise<Response>((_, reject) => {
          setTimeout(() => reject(new Error(`OpenRouter hard timeout after ${OPENROUTER_HARD_TIMEOUT_MS}ms`)), OPENROUTER_HARD_TIMEOUT_MS);
        }),
      ]);

      const bodyText = await response.text();

      if (!response.ok) {
        throw new Error(`OpenRouter HTTP ${response.status} (${bodyText.slice(0, 180)})`);
      }

      try {
        return JSON.parse(bodyText) as {
          choices?: Array<{ message?: { content?: unknown } }>;
        };
      } catch {
        // 某些情况下返回体可能被网关包装为纯文本，保留为 content 继续下游 JSON 提取。
        return {
          choices: [{ message: { content: bodyText } }],
        };
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt >= OPENROUTER_MAX_RETRIES) {
        break;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error("OpenRouter unknown error");
}

function buildMessages(prompt: string, payloadSignals: Array<{ title: string; url: string; source: string; score: number; publishedAt: string | null }>) {
  return [
    {
      role: "system",
      content: prompt,
    },
    {
      role: "user",
      content: JSON.stringify({ signals: payloadSignals }),
    },
  ];
}

export async function analyzeSignalsWithOpenRouter(
  signals: RawSignal[],
  previousTitles: Set<string>,
  monitorKeywords: string[] = [],
): Promise<{ hotspots: Hotspot[]; model: string; warning?: string }> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL ?? DEFAULT_MODEL;
  const keywordMode = monitorKeywords.length > 0;
  const activeKeywords = getActiveKeywords(monitorKeywords);
  const filteredSignals = keywordMode ? filterSignalsByKeywords(signals, activeKeywords) : signals;
  const minimumHotspots = keywordMode ? 1 : 3;

  if (keywordMode && filteredSignals.length === 0) {
    return emptyResult(
      model,
      `当前来源中没有命中关键词（${monitorKeywords.join("、")}）的热点。`,
    );
  }

  if (!apiKey) {
    return emptyResult(model, "缺少 OPENROUTER_API_KEY，无法完成 OpenRouter 处理。");
  }

  const payloadSignals = filteredSignals.slice(0, 80).map((signal) => ({
    title: signal.title,
    url: signal.url,
    source: signal.source,
    score: signal.score ?? 0,
    publishedAt: signal.publishedAt ?? null,
  }));

  const prompt = [
    "你是AI新闻监控分析器。",
    "请从输入信号中识别最值得AI编程博主跟进的热点，输出严格JSON。",
    keywordMode
      ? `你必须只保留与这些关键词直接相关的热点：${monitorKeywords.join("、")}。不相关内容禁止输出。`
      : "你必须只保留与AI、大模型、人工智能直接相关的热点，不相关内容禁止输出。如果输入信号里没有非常明确的AI热点，也要输出最接近AI主题的3条最相关结果，不能返回空数组。",
    keywordMode
      ? `关键词模式要求：每个关键词都尽可能产出多条热点，不要限制为每个关键词只输出1条。关键词列表：${monitorKeywords.join("、")}`
      : "",
    "评分标准：新颖性、传播度、技术价值、可写作性。",
    "避免重复、避免空泛总结，给出可行动原因。",
    `至少返回 ${minimumHotspots} 条热点，除非关键词模式下确实没有命中关键词。`,
    "每条热点必须包含真实来源 sourceRefs（如：微博/B站/知乎/搜索引擎），且 sourceRefs 不能为空数组。",
    "JSON格式：{\"hotspots\":[{\"title\":string,\"summary\":string,\"reason\":string,\"keywords\":string[],\"sourceRefs\":string[],\"score\":number,\"url\":string}]}",
    "只返回JSON，不要markdown。",
  ].join("\n");

  try {
    const raw = await requestOpenRouterJson(apiKey, model, buildMessages(prompt, payloadSignals));
    const content = normalizeContent(raw.choices?.[0]?.message?.content);

    try {
      const extracted = extractJson(content);
      const parsed = aiOutputSchema.parse(JSON.parse(extracted));

      const hotspots: Hotspot[] = parsed.hotspots.map((item, index) => {
        const trend = previousTitles.has(item.title) ? "rising" : "new";

        return {
          id: `ai-${index}-${item.title.slice(0, 16)}`,
          title: item.title,
          summary: item.summary,
          reason: item.reason,
          keywords: item.keywords,
          sourceRefs: inferSourceRefs(item, filteredSignals),
          trend,
          score: item.score,
          url: item.url,
        };
      });

      const strictHotspots = keywordMode
        ? dedupeHotspotsByUrl(filterHotspotsByKeywords(hotspots, activeKeywords))
        : dedupeHotspotsByUrl(hotspots);
      if (keywordMode && strictHotspots.length === 0) {
        return emptyResult(model, "OpenRouter 输出未命中监控关键词，已丢弃结果。");
      }

      return { hotspots: strictHotspots, model };
    } catch {
      const repairMessages = [
        {
          role: "system",
          content: [
            "你是 JSON 修复器。",
            "请把用户输入中已经给出的模型输出修复成合法 JSON。",
            "只返回 JSON，不要解释，不要 markdown。",
            `默认模式下至少输出 ${minimumHotspots} 条热点；关键词模式下至少输出 1 条热点。`,
            "必须符合格式：{\"hotspots\":[{\"title\":string,\"summary\":string,\"reason\":string,\"keywords\":string[],\"sourceRefs\":string[],\"score\":number,\"url\":string}]}",
          ].join("\n"),
        },
        {
          role: "user",
          content: JSON.stringify({
            originalPrompt: prompt,
            originalSignals: payloadSignals,
            invalidOutput: content,
          }),
        },
      ];

      const repairedRaw = await requestOpenRouterJson(apiKey, model, repairMessages);
      const repairedContent = normalizeContent(repairedRaw.choices?.[0]?.message?.content);
      const repairedExtracted = extractJson(repairedContent);
      const repairedParsed = aiOutputSchema.parse(JSON.parse(repairedExtracted));

      const repairedHotspots: Hotspot[] = repairedParsed.hotspots.map((item, index) => {
        const trend = previousTitles.has(item.title) ? "rising" : "new";

        return {
          id: `ai-${index}-${item.title.slice(0, 16)}`,
          title: item.title,
          summary: item.summary,
          reason: item.reason,
          keywords: item.keywords,
          sourceRefs: inferSourceRefs(item, filteredSignals),
          trend,
          score: item.score,
          url: item.url,
        };
      });

      const strictHotspots = keywordMode
        ? dedupeHotspotsByUrl(filterHotspotsByKeywords(repairedHotspots, activeKeywords))
        : dedupeHotspotsByUrl(repairedHotspots);
      if (keywordMode && strictHotspots.length === 0) {
        return emptyResult(model, "OpenRouter 输出未命中监控关键词，已丢弃结果。");
      }

      return { hotspots: strictHotspots, model };
    }
  } catch {
    const fallbackHotspots = buildFallbackHotspotsFromSignals(filteredSignals, previousTitles, activeKeywords, keywordMode);

    if (fallbackHotspots.length > 0) {
      return {
        hotspots: fallbackHotspots,
        model,
        warning: "OpenRouter 响应解析失败，已切换为原始信号兜底结果。",
      };
    }

    return emptyResult(model, "OpenRouter 响应解析失败，且无可用信号用于兜底输出。");
  }
}
