import { NextRequest, NextResponse } from "next/server";
import { analyzeMint, isValidSolanaMint } from "@/lib/analyze";

// GET /api/analyze?mint=<solana mint address>
// Server-side only: every CoinGecko / Solana RPC call happens here,
// never from the browser (so the API key is never exposed).
export async function GET(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint")?.trim() ?? "";

  if (!mint) {
    return NextResponse.json(
      { error: "Missing query parameter: mint" },
      { status: 400 }
    );
  }
  if (!isValidSolanaMint(mint)) {
    return NextResponse.json(
      {
        error:
          "Invalid Solana mint address — expected a base58 address, 32–44 characters.",
      },
      { status: 400 }
    );
  }

  try {
    const result = await analyzeMint(mint);
    // Cache for 60s at the edge; analysis is live but cheap to re-run.
    return NextResponse.json(result, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120" },
    });
  } catch (e) {
    console.error("analyze failed", e);
    return NextResponse.json(
      { error: `Analysis failed: ${(e as Error).message}` },
      { status: 502 }
    );
  }
}
