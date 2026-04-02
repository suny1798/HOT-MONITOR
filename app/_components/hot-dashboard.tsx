"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const AUTO_REFRESH_MS = 30 * 60 * 1000;
const KEYWORDS_STORAGE_KEY = "hot-monitor-keywords";

type Trend = "new" | "rising" | "stable";

interface Hotspot {
  id: string;
  title: string;
  summary: string;
  reason: string;
  keywords: string[];
  sourceRefs: string[];
  trend: Trend;
  score: number;
  url: string;
}

interface NotificationItem {
  id: string;
  title: string;
  trend: Trend;
  createdAt: string;
}

interface ApiResult {
  snapshot: {
    generatedAt: string;
    hotspots: Hotspot[];
    model: string;
    warning?: string;
  };
  notifications: NotificationItem[];
  sourceWarnings: string[];
}

/* Modern trend badge with enhanced colors */
function TrendBadge({ trend }: { trend: Trend }) {
  const styles: Record<Trend, string> = {
    new: "bg-gradient-to-r from-[#ff006e] to-[#ff4081] text-white shadow-lg shadow-[#ff006e]/50",
    rising: "bg-gradient-to-r from-[#8b5cf6] to-[#a78bfa] text-white shadow-lg shadow-[#8b5cf6]/50",
    stable: "bg-gradient-to-r from-[#00d9ff] to-[#00f5ff] text-black shadow-lg shadow-[#00d9ff]/50",
  };

  const labels: Record<Trend, string> = {
    new: "🔥 新热点",
    rising: "📈 升温",
    stable: "✨ 稳定",
  };

  return (
    <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${styles[trend]}`}>
      {labels[trend]}
    </span>
  );
}

export function HotDashboard() {
  const [data, setData] = useState<ApiResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<NotificationItem[]>([]);
  const [monitorKeywords, setMonitorKeywords] = useState<string[]>([]);
  const [keywordInput, setKeywordInput] = useState("");
  const toastIdSetRef = useRef<Set<string>>(new Set());
  const keywordsRef = useRef<string[]>([]);

  const fetchHotspots = useCallback(async (options?: { force?: boolean; keywords?: string[] }) => {
    const force = options?.force ?? false;
    const keywords = options?.keywords ?? keywordsRef.current;

    try {
      const params = new URLSearchParams();
      if (force) {
        params.set("force", "1");
      }
      if (keywords.length > 0) {
        params.set("keywords", keywords.join(","));
      }

      const query = params.toString();
      const res = await fetch(`/api/hotspots${query ? `?${query}` : ""}`, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`请求失败：${res.status}`);
      }

      const body = (await res.json()) as ApiResult;
      setData(body);
      setError(null);

      const freshToasts = body.notifications.filter((item) => !toastIdSetRef.current.has(item.id));
      if (freshToasts.length > 0) {
        setToasts((prev) => [...freshToasts, ...prev].slice(0, 5));
        freshToasts.forEach((item) => toastIdSetRef.current.add(item.id));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    keywordsRef.current = monitorKeywords;
  }, [monitorKeywords]);

  useEffect(() => {
    const cachedKeywordsRaw = window.localStorage.getItem(KEYWORDS_STORAGE_KEY);
    const cachedKeywords = cachedKeywordsRaw
      ? cachedKeywordsRaw
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];

    setMonitorKeywords(cachedKeywords);
    fetchHotspots({ force: true, keywords: cachedKeywords });
  }, [fetchHotspots]);

  useEffect(() => {
    const timer = setInterval(() => {
      fetchHotspots({ keywords: monitorKeywords });
    }, AUTO_REFRESH_MS);

    return () => clearInterval(timer);
  }, [fetchHotspots, monitorKeywords]);

  useEffect(() => {
    window.localStorage.setItem(KEYWORDS_STORAGE_KEY, monitorKeywords.join(","));
  }, [monitorKeywords]);

  const addKeyword = () => {
    const next = keywordInput.trim().toLowerCase();
    if (!next) {
      return;
    }

    if (monitorKeywords.includes(next)) {
      setKeywordInput("");
      return;
    }

    const nextKeywords = [...monitorKeywords, next].slice(0, 8);
    setMonitorKeywords(nextKeywords);
    setKeywordInput("");
    fetchHotspots({ force: true, keywords: nextKeywords });
  };

  const removeKeyword = (keyword: string) => {
    const nextKeywords = monitorKeywords.filter((item) => item !== keyword);
    setMonitorKeywords(nextKeywords);
    fetchHotspots({ force: true, keywords: nextKeywords });
  };

  useEffect(() => {
    if (toasts.length === 0) {
      return;
    }

    const timer = setTimeout(() => {
      setToasts((prev) => prev.slice(0, -1));
    }, 5000);

    return () => clearTimeout(timer);
  }, [toasts]);

  const pulseItems = useMemo(() => (data?.snapshot.hotspots ?? []).slice(0, 6), [data]);

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#0a0e27]">
      {/* Animated background mesh */}
      <div className="absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-40 h-80 w-80 rounded-full bg-gradient-to-br from-[#00d9ff]/20 to-transparent blur-3xl animate-first" />
        <div className="absolute -bottom-40 -right-40 h-96 w-96 rounded-full bg-gradient-to-tl from-[#8b5cf6]/20 to-transparent blur-3xl animate-second" />
        <div className="absolute top-1/2 left-1/3 h-80 w-80 rounded-full bg-gradient-to-br from-[#ff006e]/10 to-transparent blur-3xl animate-third" />
      </div>

      {/* Grid background */}
      <div className="absolute inset-0 radar-grid opacity-30" />

      {/* Content layer */}
      <div className="relative z-10 min-h-screen flex flex-col">
        {/* Header - Modern hero section */}
        <header className="border-b border-[#00d9ff]/20 bg-gradient-to-b from-[#0a0e27]/80 to-[#0a0e27]/40 backdrop-blur-xl px-4 py-8 md:px-8 md:py-10">
          <div className="max-w-7xl mx-auto">
            <div className="flex items-start justify-between gap-6 mb-6">
              <div className="flex-1">
                <div className="flex items-center gap-3 mb-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-[#00d9ff] to-[#8b5cf6] text-sm font-bold text-white">
                    🔥
                  </div>
                  <p className="text-xs md:text-sm tracking-widest text-[#00d9ff]/70 font-mono">HOTSPOT TRACKER</p>
                </div>
                <h1 className="text-3xl md:text-5xl font-bold bg-gradient-to-r from-[#00d9ff] via-[#8b5cf6] to-[#ff006e] bg-clip-text text-transparent leading-tight">
                  AI 热点脉冲看板
                </h1>
                <p className="mt-3 text-sm md:text-base text-[#f5f5f7]/70">
                  七万八千个小时的等待只为一瞬间的发现。实时追踪最新热点，抢占先机。
                </p>
              </div>
              <button
                onClick={() => fetchHotspots({ force: true })}
                className="group relative h-12 px-6 rounded-lg font-semibold text-sm overflow-hidden flex items-center gap-2 whitespace-nowrap"
              >
                <div className="absolute inset-0 bg-gradient-to-r from-[#00d9ff] to-[#8b5cf6] opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                <div className="absolute inset-0.5 bg-[#0a0e27] rounded-md" />
                <span className="relative z-10 bg-gradient-to-r from-[#00d9ff] to-[#8b5cf6] bg-clip-text text-transparent group-hover:text-white transition-colors">
                  {loading ? "刷新中..." : "🔄 立即刷新"}
                </span>
              </button>
            </div>

            {/* Update status */}
            <div className="flex items-center gap-2 text-xs md:text-sm text-[#f5f5f7]/60 font-mono">
              <div className="flex items-center gap-1">
                <div className={`h-2 w-2 rounded-full ${loading ? "animate-pulse bg-[#ff006e]" : "bg-[#00d9ff]"}`} />
                <span>{loading ? "正在抓取多源热点..." : "✓ 已就绪"}</span>
              </div>
              {!loading && data && (
                <span className="text-[#00d9ff]/50">
                  • 更新于 {new Date(data.snapshot.generatedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
          </div>
        </header>

        {/* Keywords monitoring panel */}
        <div className="border-b border-[#00d9ff]/20 backdrop-blur-sm px-4 py-6 md:px-8">
          <div className="max-w-7xl mx-auto">
            <div className="space-y-3">
              <div>
                <label className="text-xs md:text-sm font-bold text-[#00d9ff] tracking-wider block mb-3">
                  ⚡ 监控关键词（最多8个）
                </label>
                <div className="flex flex-wrap gap-2 mb-3">
                  {monitorKeywords.length === 0 ? (
                    <span className="text-xs md:text-sm text-[#f5f5f7]/50">
                      未设置，默认监控 AI / LLM / 人工智能
                    </span>
                  ) : (
                    monitorKeywords.map((keyword) => (
                      <button
                        key={keyword}
                        onClick={() => removeKeyword(keyword)}
                        className="group relative px-3 py-1.5 rounded-full text-xs font-semibold overflow-hidden"
                      >
                        <div className="absolute inset-0 bg-gradient-to-r from-[#00d9ff]/20 to-[#8b5cf6]/20 group-hover:from-[#ff006e]/30 group-hover:to-[#ff006e]/20 transition-colors" />
                        <div className="absolute inset-0.5 border border-[#00d9ff]/40 rounded-full group-hover:border-[#ff006e]/60 transition-colors" />
                        <span className="relative z-10 bg-gradient-to-r from-[#00d9ff] to-[#8b5cf6] bg-clip-text text-transparent group-hover:text-[#ff006e]">
                          #{keyword}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1 relative group">
                  <input
                    value={keywordInput}
                    onChange={(event) => setKeywordInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addKeyword();
                      }
                    }}
                    placeholder="输入关键词：DeepSeek、o1、Claude 等"
                    className="w-full h-11 px-4 rounded-lg text-sm bg-[#0f172a]/50 border border-[#00d9ff]/30 text-[#f5f5f7] placeholder-[#f5f5f7]/40 outline-none focus:border-[#00d9ff] focus:shadow-lg focus:shadow-[#00d9ff]/20 transition-all"
                  />
                  <div className="absolute bottom-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-[#00d9ff] to-transparent opacity-0 group-focus-within:opacity-100 transition-opacity" />
                </div>
                <button
                  type="button"
                  onClick={addKeyword}
                  disabled={!keywordInput.trim()}
                  className="group relative h-11 px-6 rounded-lg font-semibold text-sm overflow-hidden disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="absolute inset-0 bg-gradient-to-r from-[#8b5cf6] to-[#ff006e] opacity-100 group-hover:opacity-80 group-disabled:opacity-40 transition-opacity" />
                  <span className="relative z-10 text-white block">添加监控</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Main content grid */}
        <main className="flex-1 px-4 py-8 md:px-8 overflow-auto">
          <div className="max-w-7xl mx-auto">
            <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
              {/* Hotspots pulse stream - Main section */}
              <section>
                <div className="space-y-4">
                  <div>
                    <h2 className="text-xl md:text-2xl font-bold text-[#f5f5f7] mb-1">
                      🎯 热点脉冲流
                    </h2>
                    <p className="text-sm text-[#f5f5f7]/60">
                      通过 AI 智能识别，展示最新最热的话题
                    </p>
                  </div>

                  <div className="grid gap-3">
                    {pulseItems.length === 0 ? (
                      <div className="group relative rounded-xl border border-[#00d9ff]/20 bg-gradient-to-br from-[#0f172a]/50 to-[#0a0e27] p-6 text-center">
                        <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-[#00d9ff]/5 to-[#8b5cf6]/5 opacity-0 group-hover:opacity-100 transition-opacity" />
                        <div className="relative z-10 space-y-2">
                          <p className="text-[#f5f5f7]/70 font-mono text-sm">正在初始化热点系统...</p>
                          <div className="flex justify-center gap-1">
                            <div className="h-2 w-2 rounded-full bg-[#00d9ff] animate-pulse" />
                            <div className="h-2 w-2 rounded-full bg-[#8b5cf6] animate-pulse" style={{ animationDelay: "0.2s" }} />
                            <div className="h-2 w-2 rounded-full bg-[#ff006e] animate-pulse" style={{ animationDelay: "0.4s" }} />
                          </div>
                        </div>
                      </div>
                    ) : (
                      pulseItems.map((item, idx) => (
                        <a
                          key={item.id}
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="group relative rounded-xl overflow-hidden cursor-pointer"
                          style={{ animationDelay: `${idx * 50}ms` }}
                        >
                          {/* Gradient background */}
                          <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                            <div className="absolute inset-0 bg-gradient-to-r from-[#00d9ff]/10 via-[#8b5cf6]/10 to-[#ff006e]/10" />
                          </div>

                          {/* Border */}
                          <div className="absolute inset-0 border border-[#00d9ff]/20 group-hover:border-[#00d9ff]/50 rounded-xl transition-colors" />

                          {/* Content */}
                          <div className="relative z-10 bg-[#0f172a]/40 backdrop-blur-sm p-5 rounded-xl group-hover:bg-[#0f172a]/60 transition-colors duration-300">
                            {/* Header with title and badge */}
                            <div className="flex items-start justify-between gap-4 mb-3">
                              <h3 className="text-base md:text-lg font-bold text-[#f5f5f7] leading-snug group-hover:text-[#00d9ff] transition-colors flex-1">
                                {item.title}
                              </h3>
                              <div className="flex-shrink-0">
                                <TrendBadge trend={item.trend} />
                              </div>
                            </div>

                            {/* Summary */}
                            <p className="text-sm text-[#f5f5f7]/80 leading-relaxed mb-4">
                              {item.summary}
                            </p>

                            {/* Keywords tags */}
                            <div className="flex flex-wrap gap-2 mb-4">
                              {item.keywords.map((tag) => (
                                <span
                                  key={`${item.id}-${tag}`}
                                  className="px-2.5 py-1 rounded-full text-xs font-semibold bg-gradient-to-r from-[#00d9ff]/20 to-[#8b5cf6]/20 text-[#00d9ff] border border-[#00d9ff]/30 group-hover:from-[#00d9ff]/30 group-hover:to-[#8b5cf6]/30 group-hover:border-[#00d9ff]/50 transition-all"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>

                            {/* Footer meta */}
                            <div className="flex items-center justify-between text-xs text-[#f5f5f7]/60 font-mono">
                              <span>热度 {item.score}/100</span>
                              <span>{item.sourceRefs.length > 0 ? item.sourceRefs.slice(0, 2).join(" • ") : "多源"}</span>
                            </div>
                          </div>

                          {/* Glow effect on hover */}
                          <div className="absolute -inset-1 bg-gradient-to-r from-[#00d9ff]/0 via-[#8b5cf6]/0 to-[#ff006e]/0 group-hover:from-[#00d9ff]/20 group-hover:via-[#8b5cf6]/20 group-hover:to-[#ff006e]/20 rounded-xl blur opacity-0 group-hover:opacity-50 -z-10 transition-all duration-300" />
                        </a>
                      ))
                    )}
                  </div>
                </div>
              </section>

              {/* Right sidebar */}
              <section className="space-y-5">
                {/* Alerts stack */}
                <div className="relative group rounded-xl overflow-hidden">
                  <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity">
                    <div className="absolute inset-0 bg-gradient-to-br from-[#ff006e]/5 to-[#8b5cf6]/5" />
                  </div>
                  <div className="absolute inset-0 border border-[#ff006e]/20 group-hover:border-[#ff006e]/40 rounded-xl transition-colors" />

                  <div className="relative z-10 bg-[#0f172a]/40 backdrop-blur-sm p-5 rounded-xl">
                    <h2 className="text-lg font-bold text-[#f5f5f7] mb-1">📢 热点告警</h2>
                    <p className="text-xs text-[#f5f5f7]/60 mb-4">实时变化通知</p>

                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {(data?.notifications ?? []).length === 0 ? (
                        <p className="text-xs text-[#f5f5f7]/50 text-center py-4">暂无告警</p>
                      ) : (
                        (data?.notifications ?? []).map((n) => (
                          <div
                            key={n.id}
                            className="group/item p-3 rounded-lg bg-[#0a0e27]/30 border border-[#ff006e]/20 group-hover/item:border-[#ff006e]/40 group-hover/item:bg-[#0a0e27]/60 transition-all hover:shadow-lg hover:shadow-[#ff006e]/20"
                          >
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <p className="text-xs font-bold text-[#f5f5f7] line-clamp-2">{n.title}</p>
                              <TrendBadge trend={n.trend} />
                            </div>
                            <p className="text-xs text-[#f5f5f7]/50">
                              {new Date(n.createdAt).toLocaleTimeString()}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {/* System status */}
                <div className="relative group rounded-xl overflow-hidden">
                  <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity">
                    <div className="absolute inset-0 bg-gradient-to-br from-[#00d9ff]/5 to-[#8b5cf6]/5" />
                  </div>
                  <div className="absolute inset-0 border border-[#00d9ff]/20 group-hover:border-[#00d9ff]/40 rounded-xl transition-colors" />

                  <div className="relative z-10 bg-[#0f172a]/40 backdrop-blur-sm p-5 rounded-xl space-y-3">
                    <h2 className="text-lg font-bold text-[#f5f5f7]">⚙️ 系统状态</h2>

                    <div className="space-y-2 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-[#f5f5f7]/70">AI 模型</span>
                        <span className="font-mono text-[#00d9ff]">{data?.snapshot.model ?? "—"}</span>
                      </div>

                      {error && (
                        <div className="px-3 py-2 rounded-lg bg-[#ff006e]/20 border border-[#ff006e]/40 text-[#ff006e] text-xs font-semibold">
                          ⚠️ {error}
                        </div>
                      )}

                      {data?.snapshot.warning && (
                        <div className="px-3 py-2 rounded-lg bg-[#8b5cf6]/20 border border-[#8b5cf6]/40 text-[#8b5cf6] text-xs font-semibold line-clamp-2">
                          💡 {data.snapshot.warning}
                        </div>
                      )}

                      {data?.sourceWarnings?.length ? (
                        <div className="space-y-1 text-xs text-[#f5f5f7]/60">
                          {data.sourceWarnings.map((w) => (
                            <p key={w}>📡 {w}</p>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </main>
      </div>

      {/* Toast notifications - Fixed position */}
      <div className="fixed right-4 top-24 z-50 w-full max-w-sm space-y-2 pointer-events-none md:right-8 md:top-8">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="animate-toast-in group relative rounded-lg overflow-hidden pointer-events-auto"
          >
            <div className="absolute inset-0 bg-gradient-to-r from-[#ff006e]/20 via-[#8b5cf6]/20 to-[#ff006e]/20 opacity-0 group-hover:opacity-100 transition-opacity" />
            <div className="absolute inset-0 border border-[#ff006e]/40 rounded-lg group-hover:border-[#ff006e]/70 transition-colors" />

            <div className="relative z-10 bg-[#0f172a]/95 backdrop-blur-xl p-4 rounded-lg">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-[#ff006e] tracking-wider mb-1">🔔 新热点</p>
                  <p className="text-sm font-semibold text-[#f5f5f7] line-clamp-2">{toast.title}</p>
                </div>
                <TrendBadge trend={toast.trend} />
              </div>
            </div>

            <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r from-[#ff006e] to-[#8b5cf6] group-hover:shadow-lg group-hover:shadow-[#ff006e]/50" />
          </div>
        ))}
      </div>
    </div>
  );
}
