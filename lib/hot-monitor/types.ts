export type SourceName = "weibo" | "bilibili" | "zhihu" | "search";

export interface RawSignal {
  id: string;
  title: string;
  url: string;
  source: SourceName;
  siteHost?: string;
  siteLabel?: string;
  score?: number;
  publishedAt?: string;
}

export type TrendChange = "new" | "rising" | "stable";

export interface Hotspot {
  id: string;
  title: string;
  summary: string;
  reason: string;
  keywords: string[];
  sourceRefs: string[];
  trend: TrendChange;
  score: number;
  url: string;
}

export interface HotspotSnapshot {
  generatedAt: string;
  hotspots: Hotspot[];
  model: string;
  warning?: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  trend: TrendChange;
  createdAt: string;
}

export interface SourcePullResult {
  signals: RawSignal[];
  warnings: string[];
}
