// Core analysis logic for the Solana Token Due-Diligence Agent.
// All external data is fetched LIVE here (server-side only). Nothing is
// mocked or hardcoded. A failed endpoint is reported as failed/unavailable,
// never filled in with invented numbers.

import { Connection, PublicKey } from "@solana/web3.js";

export type CheckStatus = "pass" | "warn" | "fail" | "unavailable";

export interface Check {
  id: string;
  name: string;
  status: CheckStatus;
  /** Human-readable value, e.g. "null (renounced)" or "$142,300". */
  value: string;
  detail: string;
  source: string;
  sourceUrl?: string;
  /** Weight in the 0-100 score. Unavailable checks are excluded from the denominator. */
  weight: number;
  /** Points earned (0..weight). */
  earned: number;
}

export interface TopHolder {
  address: string;
  amount: string;
  pct: number;
}

export interface PoolInfo {
  dex: string;
  pairAddress: string;
  baseTokenPriceUsd: number | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  createdAt: string | null;
  poolUrl: string | null;
}

export interface AnalysisResult {
  mint: string;
  analyzedAt: string;
  token: {
    decimals: number | null;
    supply: string | null;
    supplyUi: number | null;
    mintAuthority: string | null;
    freezeAuthority: string | null;
    existsOnChain: boolean;
  };
  price: {
    usd: number | null;
    marketCapUsd: number | null;
    volume24hUsd: number | null;
    change24hPct: number | null;
    source: string;
  };
  chart: { t: number; price: number }[];
  coingecko: {
    coinId: string | null;
    coinUrl: string | null;
    name: string | null;
    symbol: string | null;
  };
  onchain: {
    attempted: boolean;
    /** true when the onchain endpoint returned usable data (with or without a key). */
    available: boolean;
    /** "key" | "no-key-cached" | "unauthorized" | "error" */
    mode: string;
    topPool: PoolInfo | null;
    poolCount: number | null;
    note: string;
  };
  topHolders: TopHolder[];
  topHolderPct: number | null;
  top10Pct: number | null;
  checks: Check[];
  score: number;
  verdict: "GO" | "CAUTION" | "NO-GO";
  /** How many checks actually produced data (unavailable ones excluded). */
  checksEvaluated: number;
  checksTotal: number;
  warnings: string[];
}

const CG_BASE = "https://api.coingecko.com/api/v3";
const SOLANA_RPC =
  process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

/**
 * Fiat-backed stablecoins whose issuer is SUPPOSED to hold mint/freeze
 * authority (verified live via Solana RPC, 11 Des 2026):
 * USDC mint EPjF... — mint authority BJE5MM..., freeze authority 7dGbd2...
 * For these, a held authority is a WARN (centralization by design), not a
 * FAIL — unlike an anonymous memecoin holding the same powers.
 */
const KNOWN_CENTRALIZED_ISSUERS: Record<
  string,
  { name: string; mintAuthority: string }
> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: {
    name: "Circle (USDC)",
    mintAuthority: "BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG",
  },
};

export function isValidSolanaMint(mint: string): boolean {
  if (!mint || mint.length < 32 || mint.length > 44) return false;
  if (!BASE58.test(mint)) return false;
  try {
    new PublicKey(mint);
    return true;
  } catch {
    return false;
  }
}

function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${n.toFixed(2)}`;
}

function fmtPct(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  return `${n.toFixed(2)}%`;
}

/** Extract a number from a value that may be a number, a numeric string, or absent. */
function asNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)))
    return Number(v);
  return null;
}

/** Extract a nested number, e.g. attrs.volume_usd.h24. */
function nestedNum(obj: unknown, key: string, sub: string): number | null {
  if (!obj || typeof obj !== "object") return null;
  const inner = (obj as Record<string, unknown>)[key];
  if (!inner || typeof inner !== "object") return null;
  return asNum((inner as Record<string, unknown>)[sub]);
}

async function fetchJson(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 15_000
): Promise<{ status: number; json: unknown }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

async function rpcCall(method: string, params: unknown[]): Promise<unknown> {
  // Public Solana RPC rate-limits aggressively (429). Retry a few times
  // with backoff instead of failing the check outright.
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(SOLANA_RPC, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (res.status === 429) throw new Error(`Solana RPC ${method} HTTP 429`);
      if (!res.ok) throw new Error(`Solana RPC ${method} HTTP ${res.status}`);
      const data = (await res.json()) as {
        result?: unknown;
        error?: { message?: string };
      };
      if (data.error) throw new Error(`Solana RPC ${method}: ${data.error.message}`);
      return data.result;
    } catch (e) {
      lastErr = e as Error;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    }
  }
  throw lastErr ?? new Error(`Solana RPC ${method} failed`);
}

/** CoinGecko onchain headers: key if configured, otherwise none.
 *  The onchain endpoints are ALWAYS attempted (key or not) — a 401 is
 *  reported as "unavailable", and a 200 (e.g. a cached response for a
 *  popular token) is used as real data. The key is never a precondition
 *  for trying. */
function onchainHeaders(): Record<string, string> {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (!key) return {};
  const type = (process.env.COINGECKO_KEY_TYPE || "demo").toLowerCase();
  return type === "pro" ? { "x-cg-pro-api-key": key } : { "x-cg-demo-api-key": key };
}

export async function analyzeMint(mint: string): Promise<AnalysisResult> {
  const warnings: string[] = [];
  const checks: Check[] = [];
  const analyzedAt = new Date().toISOString();
  const solscanUrl = `https://solscan.io/token/${mint}`;

  // ------------------------------------------------------------------
  // 1) Solana RPC — mint account, supply, largest accounts (always runs)
  // ------------------------------------------------------------------
  const connection = new Connection(SOLANA_RPC, "confirmed");
  let decimals: number | null = null;
  let supply: string | null = null;
  let supplyUi: number | null = null;
  let mintAuthority: string | null = null;
  let freezeAuthority: string | null = null;
  let existsOnChain = false;
  let topHolders: TopHolder[] = [];
  let topHolderPct: number | null = null;
  let top10Pct: number | null = null;
  let largestError: string | null = null;

  try {
    const info = await connection.getParsedAccountInfo(new PublicKey(mint));
    const parsed = (
      info.value?.data as { parsed?: { info?: Record<string, unknown> } }
    )?.parsed?.info;
    if (parsed) {
      existsOnChain = true;
      decimals = typeof parsed.decimals === "number" ? parsed.decimals : null;
      supply = typeof parsed.supply === "string" ? parsed.supply : null;
      mintAuthority =
        typeof parsed.mintAuthority === "string" ? parsed.mintAuthority : null;
      freezeAuthority =
        typeof parsed.freezeAuthority === "string" ? parsed.freezeAuthority : null;
    }
  } catch (e) {
    warnings.push(`Solana getAccountInfo failed: ${(e as Error).message}`);
  }

  if (!existsOnChain) {
    // No mint account on Solana mainnet: nothing else can be trusted.
    checks.push({
      id: "mint-exists",
      name: "Mint exists on Solana mainnet",
      status: "fail",
      value: "not found",
      detail: "No mint account exists at this address on Solana mainnet.",
      source: "Solana RPC",
      sourceUrl: solscanUrl,
      weight: 25,
      earned: 0,
    });
    return finish({
      mint, analyzedAt,
      token: { decimals, supply, supplyUi, mintAuthority, freezeAuthority, existsOnChain },
      topHolders, topHolderPct, top10Pct,
      price: { usd: null, marketCapUsd: null, volume24hUsd: null, change24hPct: null, source: "CoinGecko API" },
      chart: [], coingecko: { coinId: null, coinUrl: null, name: null, symbol: null },
      onchain: { attempted: false, available: false, mode: "not-attempted", topPool: null, poolCount: null, note: "Skipped — mint does not exist on-chain." },
      checks, warnings,
    });
  }

  try {
    const sup = (await rpcCall("getTokenSupply", [mint])) as {
      value?: { amount?: string; uiAmount?: number; decimals?: number };
    };
    supply = sup.value?.amount ?? supply;
    supplyUi = typeof sup.value?.uiAmount === "number" ? sup.value.uiAmount : null;
    if (typeof sup.value?.decimals === "number") decimals = sup.value.decimals;
  } catch (e) {
    warnings.push(`Solana getTokenSupply failed: ${(e as Error).message}`);
  }

  try {
    const largest = (await rpcCall("getTokenLargestAccounts", [
      mint,
      { commitment: "confirmed" },
    ])) as {
      value?: { address: string; amount: string; uiAmount?: number }[];
    };
    const accounts = largest.value ?? [];
    const total = supplyUi ?? 0;
    topHolders = accounts.slice(0, 10).map((a) => ({
      address: a.address,
      amount: a.amount,
      pct:
        total > 0 && typeof a.uiAmount === "number"
          ? (a.uiAmount / total) * 100
          : 0,
    }));
    topHolderPct = topHolders.length > 0 ? topHolders[0].pct : null;
    top10Pct =
      topHolders.length > 0
        ? topHolders.reduce((s, h) => s + h.pct, 0)
        : null;
  } catch (e) {
    largestError = (e as Error).message;
    warnings.push(
      `Solana getTokenLargestAccounts failed: ${largestError}`
    );
  }

  // ------------------------------------------------------------------
  // 2) CoinGecko public (no key) — price / mcap / volume / 24h change
  // ------------------------------------------------------------------
  let priceUsd: number | null = null;
  let mcapUsd: number | null = null;
  let vol24hUsd: number | null = null;
  let change24hPct: number | null = null;
  let coinId: string | null = null;
  let coinName: string | null = null;
  let coinSymbol: string | null = null;
  let chart: { t: number; price: number }[] = [];

  try {
    const url =
      `${CG_BASE}/simple/token_price/solana?contract_addresses=${mint}` +
      `&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_market_cap=true`;
    const { status, json } = await fetchJson(url);
    if (status === 429) {
      warnings.push("CoinGecko rate limit (429) on token price — try again in a minute.");
    } else if (status === 200 && json && typeof json === "object") {
      // CoinGecko returns the contract address key in its ORIGINAL case
      // (e.g. "So111..."), so match exact first, then case-insensitively.
      const rows = json as Record<string, Record<string, number>>;
      const row =
        rows[mint] ??
        rows[mint.toLowerCase()] ??
        Object.entries(rows).find(
          ([k]) => k.toLowerCase() === mint.toLowerCase()
        )?.[1];
      if (row) {
        priceUsd = typeof row.usd === "number" ? row.usd : null;
        mcapUsd = typeof row.usd_market_cap === "number" ? row.usd_market_cap : null;
        vol24hUsd = typeof row.usd_24h_vol === "number" ? row.usd_24h_vol : null;
        change24hPct = typeof row.usd_24h_change === "number" ? row.usd_24h_change : null;
      }
    } else {
      warnings.push(`CoinGecko token_price returned HTTP ${status}.`);
    }
  } catch (e) {
    warnings.push(`CoinGecko token_price failed: ${(e as Error).message}`);
  }

  // Coin id + 7d chart (public, no key). The contract lookup maps mint -> coin id.
  try {
    const { status, json } = await fetchJson(
      `${CG_BASE}/coins/solana/contract/${mint}`
    );
    if (status === 200 && json && typeof json === "object") {
      const c = json as { id?: string; name?: string; symbol?: string };
      coinId = c.id ?? null;
      coinName = c.name ?? null;
      coinSymbol = c.symbol ?? null;
    } else if (status === 429) {
      warnings.push("CoinGecko rate limit (429) on contract lookup — try again in a minute.");
    }
    // 404 here just means CoinGecko has no coin page for this mint — not an error.
  } catch (e) {
    warnings.push(`CoinGecko contract lookup failed: ${(e as Error).message}`);
  }

  if (coinId) {
    try {
      const { status, json } = await fetchJson(
        `${CG_BASE}/coins/${coinId}/market_chart?vs_currency=usd&days=7`
      );
      if (status === 200 && json && typeof json === "object") {
        const prices = (json as { prices?: [number, number][] }).prices ?? [];
        chart = prices
          .filter((p) => Array.isArray(p) && p.length === 2)
          .map(([t, p]) => ({ t, price: p }));
      } else if (status === 429) {
        warnings.push("CoinGecko rate limit (429) on market chart — try again in a minute.");
      }
    } catch (e) {
      warnings.push(`CoinGecko market chart failed: ${(e as Error).message}`);
    }
  }

  // ------------------------------------------------------------------
  // 3) CoinGecko onchain — ALWAYS attempted (key if set, bare if not).
  //    200 -> use data. 401 -> "unavailable — Analyst API key required".
  //    Anything else -> unavailable with the real reason.
  // ------------------------------------------------------------------
  const hasKey = Boolean(process.env.COINGECKO_API_KEY?.trim());
  let onchainAvailable = false;
  let onchainMode = "unauthorized";
  let onchainNote = "";
  let topPool: PoolInfo | null = null;
  let poolCount: number | null = null;

  try {
    const [tok, pools] = await Promise.all([
      fetchJson(`${CG_BASE}/onchain/networks/solana/tokens/${mint}`, onchainHeaders()),
      fetchJson(`${CG_BASE}/onchain/networks/solana/tokens/${mint}/pools`, onchainHeaders()),
    ]);

    if (tok.status === 200 && pools.status === 200) {
      onchainAvailable = true;
      onchainMode = hasKey ? "key" : "no-key-cached";
      const poolList = (
        (pools.json as { data?: unknown[] })?.data ?? []
      ) as Record<string, Record<string, unknown>>[];
      poolCount = poolList.length;
      // Pick the pool with the largest reserve (liquidity) in USD.
      let best: Record<string, Record<string, unknown>> | null = null;
      let bestReserve = -1;
      for (const p of poolList) {
        const attrs = (p.attributes ?? {}) as Record<string, unknown>;
        const reserve = Number(attrs.reserve_in_usd ?? -1);
        if (Number.isFinite(reserve) && reserve > bestReserve) {
          bestReserve = reserve;
          best = p;
        }
      }
      if (best) {
        const a = (best.attributes ?? {}) as Record<string, unknown>;
        const rel = (best.relationships ?? {}) as Record<string, { data?: { id?: string } }>;
        topPool = {
          dex: String(a.dex_id ?? "unknown"),
          pairAddress: String(rel.dex_pair?.data?.id ?? best.id ?? ""),
          baseTokenPriceUsd: asNum(a.base_token_price_usd),
          reserveUsd: asNum(a.reserve_in_usd),
          volume24hUsd: nestedNum(a, "volume_usd", "h24"),
          priceChange24hPct: nestedNum(a, "price_change_percentage", "h24"),
          createdAt: typeof a.pool_created_at === "string" ? a.pool_created_at : null,
          poolUrl: null,
        };
      }
      onchainNote = hasKey
        ? "Live CoinGecko onchain data (API key)."
        : "Live CoinGecko onchain data returned without a key (cached response for this token).";
    } else if (tok.status === 401 || pools.status === 401) {
      onchainAvailable = false;
      onchainMode = "unauthorized";
      onchainNote =
        "CoinGecko onchain endpoints returned 401 — Analyst API key required. " +
        "Set COINGECKO_API_KEY to unlock pool liquidity / pool age checks.";
    } else if (tok.status === 429 || pools.status === 429) {
      onchainAvailable = false;
      onchainMode = "error";
      onchainNote = "CoinGecko onchain rate limit (429) — try again in a minute.";
      warnings.push(onchainNote);
    } else if (tok.status === 404 || pools.status === 404) {
      onchainAvailable = false;
      onchainMode = "error";
      onchainNote = "CoinGecko onchain has no pools for this token (404).";
    } else {
      onchainAvailable = false;
      onchainMode = "error";
      onchainNote = `CoinGecko onchain returned HTTP ${tok.status}/${pools.status}.`;
      warnings.push(onchainNote);
    }
  } catch (e) {
    onchainAvailable = false;
    onchainMode = "error";
    onchainNote = `CoinGecko onchain request failed: ${(e as Error).message}`;
    warnings.push(onchainNote);
  }

  // ------------------------------------------------------------------
  // 4) Verdict engine — rule-based, transparent thresholds.
  //    Unavailable checks are EXCLUDED from the score denominator.
  // ------------------------------------------------------------------
  const coinUrl = coinId ? `https://www.coingecko.com/en/coins/${coinId}` : null;

  const push = (c: Check) => checks.push(c);

  // Mint authority (25)
  const knownIssuer = KNOWN_CENTRALIZED_ISSUERS[mint];
  const mintHeldByKnownIssuer =
    knownIssuer !== undefined &&
    mintAuthority !== null &&
    mintAuthority === knownIssuer.mintAuthority;
  push({
    id: "mint-authority",
    name: "Mint authority renounced",
    status:
      mintAuthority === null
        ? "pass"
        : mintHeldByKnownIssuer
          ? "warn"
          : "fail",
    value: mintAuthority === null ? "null (renounced)" : mintAuthority,
    detail:
      mintAuthority === null
        ? "No one can mint new tokens — supply is fixed."
        : mintHeldByKnownIssuer
          ? `Mint authority is held by ${knownIssuer.name} — expected for a fiat-backed stablecoin (the issuer can expand supply), but it is still a centralization risk, not a rug signal.`
          : "Mint authority is still set: new tokens can be minted at any time.",
    source: "Solana RPC (getAccountInfo)",
    sourceUrl: solscanUrl,
    weight: 25,
    earned:
      mintAuthority === null ? 25 : mintHeldByKnownIssuer ? 12 : 0,
  });

  // Freeze authority (15)
  push({
    id: "freeze-authority",
    name: "Freeze authority removed",
    status: freezeAuthority === null ? "pass" : "warn",
    value: freezeAuthority === null ? "null (no freeze)" : freezeAuthority,
    detail:
      freezeAuthority === null
        ? "No one can freeze holder accounts."
        : knownIssuer !== undefined
          ? "Freeze authority is still set — expected for a fiat-backed stablecoin (issuer compliance), but holder accounts can be frozen."
          : "Freeze authority is still set: holder accounts can be frozen.",
    source: "Solana RPC (getAccountInfo)",
    sourceUrl: solscanUrl,
    weight: 15,
    earned: freezeAuthority === null ? 15 : 7,
  });

  // Top holder (15)
  if (topHolderPct === null) {
    push({
      id: "top-holder",
      name: "Largest holder share",
      status: "unavailable",
      value: "n/a",
      detail: `Largest-accounts data could not be read from Solana RPC.${largestError ? ` (${largestError})` : ""}`,
      source: "Solana RPC (getTokenLargestAccounts)",
      sourceUrl: solscanUrl,
      weight: 15,
      earned: 0,
    });
  } else {
    const st = topHolderPct < 10 ? "pass" : topHolderPct <= 25 ? "warn" : "fail";
    push({
      id: "top-holder",
      name: "Largest holder share",
      status: st,
      value: fmtPct(topHolderPct),
      detail:
        st === "pass"
          ? "Largest holder owns under 10% of supply."
          : st === "warn"
            ? "Largest holder owns 10–25% — meaningful dump risk."
            : "Largest holder owns over 25% — a single wallet can crash the price.",
      source: "Solana RPC (getTokenLargestAccounts)",
      sourceUrl: solscanUrl,
      weight: 15,
      earned: st === "pass" ? 15 : st === "warn" ? 7 : 0,
    });
  }

  // Top 10 concentration (10)
  if (top10Pct === null) {
    push({
      id: "top10",
      name: "Top 10 holders share",
      status: "unavailable",
      value: "n/a",
      detail: `Largest-accounts data could not be read from Solana RPC.${largestError ? ` (${largestError})` : ""}`,
      source: "Solana RPC (getTokenLargestAccounts)",
      sourceUrl: solscanUrl,
      weight: 10,
      earned: 0,
    });
  } else {
    const st = top10Pct < 30 ? "pass" : top10Pct <= 50 ? "warn" : "fail";
    push({
      id: "top10",
      name: "Top 10 holders share",
      status: st,
      value: fmtPct(top10Pct),
      detail:
        st === "pass"
          ? "Top 10 holders together own under 30% of supply."
          : st === "warn"
            ? "Top 10 holders own 30–50% — supply is fairly concentrated."
            : "Top 10 holders own over 50% — supply is highly concentrated.",
      source: "Solana RPC (getTokenLargestAccounts)",
      sourceUrl: solscanUrl,
      weight: 10,
      earned: st === "pass" ? 10 : st === "warn" ? 5 : 0,
    });
  }

  // Pool liquidity (15) — onchain only
  if (!onchainAvailable || !topPool) {
    push({
      id: "liquidity",
      name: "Largest pool liquidity",
      status: "unavailable",
      value: "unavailable",
      detail: onchainNote,
      source: "CoinGecko API (onchain)",
      sourceUrl: coinUrl ?? undefined,
      weight: 15,
      earned: 0,
    });
  } else {
    const liq = topPool.reserveUsd;
    const st = liq !== null && liq > 100_000 ? "pass" : liq !== null && liq >= 10_000 ? "warn" : "fail";
    push({
      id: "liquidity",
      name: "Largest pool liquidity",
      status: st,
      value: `${fmtUsd(liq)} on ${topPool.dex}`,
      detail:
        st === "pass"
          ? "Largest pool holds over $100k liquidity — sells can be absorbed."
          : st === "warn"
            ? "Largest pool holds $10k–$100k — thin liquidity, expect slippage."
            : "Largest pool holds under $10k — very thin, high rug/slippage risk.",
      source: "CoinGecko API (onchain)",
      sourceUrl: coinUrl ?? undefined,
      weight: 15,
      earned: st === "pass" ? 15 : st === "warn" ? 7 : 0,
    });
  }

  // Pool age (10) — onchain only
  if (!onchainAvailable || !topPool || !topPool.createdAt) {
    push({
      id: "pool-age",
      name: "Largest pool age",
      status: "unavailable",
      value: "unavailable",
      detail: onchainAvailable
        ? "Pool has no creation date in the CoinGecko onchain response."
        : onchainNote,
      source: "CoinGecko API (onchain)",
      sourceUrl: coinUrl ?? undefined,
      weight: 10,
      earned: 0,
    });
  } else {
    const ageDays =
      (Date.now() - new Date(topPool.createdAt).getTime()) / 86_400_000;
    const st = ageDays > 30 ? "pass" : ageDays >= 7 ? "warn" : "fail";
    push({
      id: "pool-age",
      name: "Largest pool age",
      status: st,
      value: `${ageDays.toFixed(0)} days (${topPool.createdAt.slice(0, 10)})`,
      detail:
        st === "pass"
          ? "Pool is older than 30 days — survived its early phase."
          : st === "warn"
            ? "Pool is 7–30 days old — still young."
            : "Pool is under 7 days old — brand-new pools carry the highest risk.",
      source: "CoinGecko API (onchain)",
      sourceUrl: coinUrl ?? undefined,
      weight: 10,
      earned: st === "pass" ? 10 : st === "warn" ? 5 : 0,
    });
  }

  // Volume / market cap (10) — public CoinGecko
  if (mcapUsd === null || vol24hUsd === null) {
    push({
      id: "vol-mcap",
      name: "24h volume vs market cap",
      status: "unavailable",
      value: "n/a",
      detail:
        priceUsd === null
          ? "CoinGecko has no price data for this mint — volume/market-cap cannot be judged."
          : "CoinGecko returned no market cap or volume for this mint.",
      source: "CoinGecko API (simple/token_price)",
      weight: 10,
      earned: 0,
    });
  } else {
    const ratio = mcapUsd > 0 ? (vol24hUsd / mcapUsd) * 100 : 0;
    const st = ratio > 5 ? "pass" : ratio >= 1 ? "warn" : "fail";
    push({
      id: "vol-mcap",
      name: "24h volume vs market cap",
      status: st,
      value: `${fmtPct(ratio)} (${fmtUsd(vol24hUsd)} vol / ${fmtUsd(mcapUsd)} mcap)`,
      detail:
        st === "pass"
          ? "Healthy trading activity relative to size."
          : st === "warn"
            ? "Low trading activity relative to size."
            : "Almost no trading relative to size — hard to exit a position.",
      source: "CoinGecko API (simple/token_price)",
      weight: 10,
      earned: st === "pass" ? 10 : st === "warn" ? 5 : 0,
    });
  }

  return finish({
    mint, analyzedAt,
    token: { decimals, supply, supplyUi, mintAuthority, freezeAuthority, existsOnChain },
    topHolders, topHolderPct, top10Pct,
    price: {
      usd: priceUsd,
      marketCapUsd: mcapUsd,
      volume24hUsd: vol24hUsd,
      change24hPct,
      source: "CoinGecko API",
    },
    chart,
    coingecko: { coinId, coinUrl, name: coinName, symbol: coinSymbol },
    onchain: {
      attempted: true,
      available: onchainAvailable,
      mode: onchainMode,
      topPool,
      poolCount,
      note: onchainNote,
    },
    checks, warnings,
  });
}

function finish(
  partial: Omit<AnalysisResult, "score" | "verdict" | "checksEvaluated" | "checksTotal">
): AnalysisResult {
  const evaluated = partial.checks.filter((c) => c.status !== "unavailable");
  const possible = evaluated.reduce((s, c) => s + c.weight, 0);
  const earned = evaluated.reduce((s, c) => s + c.earned, 0);
  const score = possible > 0 ? Math.round((earned / possible) * 100) : 0;
  let verdict: AnalysisResult["verdict"] =
    score >= 70 ? "GO" : score >= 40 ? "CAUTION" : "NO-GO";
  const warnings = [...partial.warnings];
  // Coverage guard: a verdict built on very little live data must not read
  // as a confident GO. With fewer than 4 evaluated checks, cap at CAUTION.
  if (evaluated.length < 4 && verdict === "GO") {
    verdict = "CAUTION";
    warnings.push(
      `Only ${evaluated.length} of ${partial.checks.length} checks returned live data — verdict capped at CAUTION until more data is available.`
    );
  }
  return {
    ...partial,
    warnings,
    score,
    verdict,
    checksEvaluated: evaluated.length,
    checksTotal: partial.checks.length,
  };
}
