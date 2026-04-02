import { NextResponse } from "next/server";
import { generateHotspotSnapshot } from "@/lib/hot-monitor/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const force = searchParams.get("force") === "1";
    const keywords = (searchParams.get("keywords") ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);

    const result = await generateHotspotSnapshot({
      force,
      monitorKeywords: keywords,
    });
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      {
        error: "Failed to generate hotspots",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}
