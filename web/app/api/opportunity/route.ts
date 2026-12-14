import { NextResponse } from "next/server";
import { createRouteMcpClient } from "@/lib/mcp/client";
import { htmlToPlainText, parseFreshness } from "@/lib/route-response";

export const runtime = "nodejs";
// The first lookup of a grant can take a while; ROUTE caches it afterwards.
export const maxDuration = 60;

const MAX_DESCRIPTION_CHARS = 6000;

function firstText(result: unknown): string {
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  const block = content.find(
    (item) =>
      item &&
      typeof item === "object" &&
      (item as { type?: unknown }).type === "text" &&
      typeof (item as { text?: unknown }).text === "string",
  ) as { text: string } | undefined;
  return block?.text ?? "";
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * Returns the full details of one opportunity by calling ROUTE's
 * get_opportunity tool. Search results only carry a short description
 * preview; this is what the demo shows when someone opens a result.
 */
export async function POST(request: Request) {
  let client: Awaited<ReturnType<typeof createRouteMcpClient>> | null = null;

  try {
    const body = (await request.json()) as { url?: unknown };
    const url = typeof body.url === "string" ? body.url.trim() : "";

    if (!url || url.length > 2000 || !/^https?:\/\//i.test(url)) {
      return NextResponse.json(
        { success: false, error: "A valid opportunity URL is required." },
        { status: 400 },
      );
    }

    client = await createRouteMcpClient();

    const result = await client.callTool({
      name: "get_opportunity",
      arguments: { url },
    });

    const raw = firstText(result);

    if ((result as { isError?: boolean }).isError) {
      return NextResponse.json(
        { success: false, error: raw.slice(0, 300) || "ROUTE could not load the details." },
        { status: 502 },
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return NextResponse.json(
        { success: false, error: raw.slice(0, 300) || "ROUTE returned an unreadable answer." },
        { status: 502 },
      );
    }

    const record = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
    const metadata = (record.metadata && typeof record.metadata === "object"
      ? record.metadata
      : {}) as Record<string, unknown>;

    // Descriptions come from third-party sites. They are turned into plain
    // text here and the page only ever renders them as text.
    const description = htmlToPlainText(text(record.description) ?? "");

    return NextResponse.json({
      success: true,
      opportunity: {
        title: text(record.title),
        organization: text(record.organization),
        type: text(record.type),
        source: text(record.source),
        url: text(record.url) ?? url,
        location: text(record.location),
        deadline: text(record.deadline),
        prize: text(record.prize),
        remote: typeof record.remote === "boolean" ? record.remote : undefined,
        description:
          description.length > MAX_DESCRIPTION_CHARS
            ? `${description.slice(0, MAX_DESCRIPTION_CHARS).trimEnd()}…`
            : description,
        truncated: description.length > MAX_DESCRIPTION_CHARS,
        freshness: parseFreshness(metadata.freshness),
      },
    });
  } catch (error) {
    console.error("ROUTE opportunity details failed:", error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error && /ROUTE_MCP_URL|ECONNREFUSED|fetch failed/i.test(error.message)
            ? "I couldn't reach the ROUTE server. Check that it is running."
            : "ROUTE could not load the details. Please try again.",
      },
      { status: 502 },
    );
  } finally {
    if (client) {
      await client.close().catch(() => {});
    }
  }
}
