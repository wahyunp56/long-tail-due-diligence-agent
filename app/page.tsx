"use client";

import { useCallback, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { PublicKey } from "@solana/web3.js";
import { PriceChart } from "@/components/PriceChart";
import type { AnalysisResult, CheckStatus } from "@/lib/analyze";

const EXAMPLES = [
  { label: "SOL", mint: "So11111111111111111111111111111111111111112" },
  { label: "USDC", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { label: "BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
];

const STATUS_STYLE: Record<CheckStatus, { label: string; color: string }> = {
  pass: { label: "PASS", color: "var(--green)" },
  warn: { label: "WARN", color: "var(--amber)" },
  fail: { label: "FAIL", color: "var(--red)" },
  unavailable: { label: "UNAVAILABLE", color: "var(--muted)" },
};

function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${n.toFixed(4)}`;
}

function shortAddr(a: string) {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

export default function Home() {
  const [mint, setMint] = useState("");
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);

  const { connection } = useConnection();
  const { publicKey, connected } = useWallet();

  const analyze = useCallback(async (m: string) => {
    const target = m.trim();
    if (!target) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setBalance(null);
    try {
      const res = await fetch(`/api/analyze?mint=${encodeURIComponent(target)}`);
      const data = await res.json();
      if (!res.ok) {
        setError(
          data?.error ||
            `Request failed (HTTP ${res.status}). Please try again.`
        );
        return;
      }
      setResult(data as AnalysisResult);
    } catch (e) {
      setError(`Network error: ${(e as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  const checkBalance = useCallback(async () => {
    if (!publicKey || !result) return;
    setBalanceLoading(true);
    setBalance(null);
    try {
      const accounts = await connection.getTokenAccountsByOwner(publicKey, {
        mint: new PublicKey(result.mint),
      });
      if (accounts.value.length === 0) {
        setBalance("0 — this wallet holds none of this token.");
        return;
      }
      const parsed = accounts.value.map((a) => {
        const info = (a.account.data as { parsed?: { info?: { tokenAmount?: { uiAmountString?: string; decimals?: number } } } }).parsed?.info;
        return info?.tokenAmount?.uiAmountString ?? "?";
      });
      setBalance(`${parsed.join(", ")} ${result.coingecko.symbol ?? "tokens"}`);
    } catch (e) {
      setBalance(`Could not read balance: ${(e as Error).message}`);
    } finally {
      setBalanceLoading(false);
    }
  }, [publicKey, result, connection]);

  const verdictColor =
    result?.verdict === "GO"
      ? "var(--green)"
      : result?.verdict === "CAUTION"
        ? "var(--amber)"
        : "var(--red)";

  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "32px 16px 64px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: "0 0 4px", fontSize: 30, lineHeight: 1.2 }}>
            🔍 Solana Token Due-Diligence Agent
          </h1>
          <p style={{ margin: 0, color: "var(--muted)", maxWidth: 560 }}>
            Paste a Solana mint address. The agent checks it live — mint
            authority, freeze authority, holder concentration, pool
            liquidity, pool age, volume — and returns a{" "}
            <strong style={{ color: "var(--text)" }}>GO / CAUTION / NO-GO</strong>{" "}
            verdict with evidence for every check.
          </p>
        </div>
        <WalletMultiButton />
      </header>

      <section
        style={{
          marginTop: 24,
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: 20,
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            analyze(mint);
          }}
          style={{ display: "flex", gap: 10, flexWrap: "wrap" }}
        >
          <input
            value={mint}
            onChange={(e) => setMint(e.target.value)}
            placeholder="Solana mint address, e.g. DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"
            spellCheck={false}
            autoComplete="off"
            style={{
              flex: "1 1 320px",
              background: "var(--bg)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              color: "var(--text)",
              padding: "12px 14px",
            }}
          />
          <button
            type="submit"
            disabled={loading}
            style={{
              background: "var(--accent)",
              color: "#fff",
              border: "none",
              borderRadius: 8,
              padding: "12px 22px",
              fontWeight: 700,
              opacity: loading ? 0.6 : 1,
            }}
          >
            {loading ? "Analyzing…" : "Analyze"}
          </button>
        </form>
        <div style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ color: "var(--muted)", fontSize: 13 }}>Try:</span>
          {EXAMPLES.map((ex) => (
            <button
              key={ex.label}
              type="button"
              onClick={() => {
                setMint(ex.mint);
                analyze(ex.mint);
              }}
              style={{
                background: "var(--surface-2)",
                border: "1px solid var(--border)",
                color: "var(--text)",
                borderRadius: 999,
                padding: "4px 12px",
                fontSize: 13,
              }}
            >
              {ex.label}
            </button>
          ))}
        </div>
      </section>

      {loading && (
        <p style={{ marginTop: 24, color: "var(--muted)" }}>
          ⏳ Checking CoinGecko API + Solana RPC live — price, mint
          authority, holders, pools…
        </p>
      )}

      {error && (
        <section
          style={{
            marginTop: 24,
            background: "#2a1218",
            border: "1px solid var(--red)",
            borderRadius: "var(--radius)",
            padding: 16,
          }}
        >
          <strong style={{ color: "var(--red)" }}>Error</strong>
          <p style={{ margin: "6px 0 0" }}>{error}</p>
          {error.includes("429") && (
            <p style={{ margin: "6px 0 0", color: "var(--muted)" }}>
              CoinGecko rate limit — please wait about a minute and try again.
            </p>
          )}
        </section>
      )}

      {result && (
        <div style={{ marginTop: 24 }}>
          {/* Verdict */}
          <section
            style={{
              background: "var(--surface)",
              border: `2px solid ${verdictColor}`,
              borderRadius: "var(--radius)",
              padding: 20,
              display: "flex",
              gap: 20,
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            <div
              style={{
                fontSize: 40,
                fontWeight: 900,
                color: verdictColor,
                lineHeight: 1,
              }}
            >
              {result.verdict}
            </div>
            <div style={{ flex: "1 1 200px" }}>
              <div style={{ fontSize: 20, fontWeight: 700 }}>
                Score {result.score}/100
              </div>
              <div style={{ color: "var(--muted)", fontSize: 13 }}>
                {result.checksEvaluated} of {result.checksTotal} checks had
                live data · GO ≥ 70 · CAUTION 40–69 · NO-GO &lt; 40
              </div>
              <div style={{ fontSize: 13, marginTop: 4 }}>
                {result.coingecko.name
                  ? `${result.coingecko.name} (${result.coingecko.symbol ?? ""})`
                  : "Unknown token"}{" "}
                ·{" "}
                <a
                  href={`https://solscan.io/token/${result.mint}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Solscan ↗
                </a>
                {result.coingecko.coinUrl && (
                  <>
                    {" · "}
                    <a href={result.coingecko.coinUrl} target="_blank" rel="noreferrer">
                      CoinGecko ↗
                    </a>
                  </>
                )}
              </div>
            </div>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>
              <div>Price: <strong style={{ color: "var(--text)" }}>{result.price.usd !== null ? `$${result.price.usd.toLocaleString(undefined, { maximumFractionDigits: 6 })}` : "n/a"}</strong></div>
              <div>Market cap: <strong style={{ color: "var(--text)" }}>{fmtUsd(result.price.marketCapUsd)}</strong></div>
              <div>24h volume: <strong style={{ color: "var(--text)" }}>{fmtUsd(result.price.volume24hUsd)}</strong></div>
              <div>24h change: <strong style={{ color: result.price.change24hPct !== null && result.price.change24hPct >= 0 ? "var(--green)" : "var(--red)" }}>{result.price.change24hPct !== null ? `${result.price.change24hPct.toFixed(2)}%` : "n/a"}</strong></div>
              <div style={{ marginTop: 4 }}>Data: CoinGecko API</div>
            </div>
          </section>

          {result.warnings.length > 0 && (
            <section style={{ marginTop: 16, color: "var(--amber)", fontSize: 13 }}>
              {result.warnings.map((w, i) => (
                <div key={i}>⚠️ {w}</div>
              ))}
            </section>
          )}

          {/* Onchain note */}
          <section
            style={{
              marginTop: 16,
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: 16,
              fontSize: 13,
              color: "var(--muted)",
            }}
          >
            <strong style={{ color: "var(--text)" }}>CoinGecko onchain: </strong>
            {result.onchain.available
              ? `${result.onchain.note} ${result.onchain.poolCount !== null ? `${result.onchain.poolCount} pool(s) found.` : ""}`
              : result.onchain.note}
            {result.onchain.topPool && (
              <div style={{ marginTop: 6, color: "var(--text)" }}>
                Largest pool: {result.onchain.topPool.dex} · liquidity{" "}
                {fmtUsd(result.onchain.topPool.reserveUsd)} · 24h vol{" "}
                {fmtUsd(result.onchain.topPool.volume24hUsd)}
                {result.onchain.topPool.createdAt &&
                  ` · created ${result.onchain.topPool.createdAt.slice(0, 10)}`}
              </div>
            )}
          </section>

          {/* Checks */}
          <h2 style={{ marginTop: 28, marginBottom: 12 }}>Evidence — every check</h2>
          <div style={{ display: "grid", gap: 12 }}>
            {result.checks.map((c) => {
              const st = STATUS_STYLE[c.status];
              return (
                <article
                  key={c.id}
                  style={{
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderLeft: `4px solid ${st.color}`,
                    borderRadius: "var(--radius)",
                    padding: "14px 16px",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <strong>{c.name}</strong>
                    <span style={{ color: st.color, fontWeight: 800, fontSize: 13 }}>
                      {st.label} · {c.status === "unavailable" ? "excluded from score" : `${c.earned}/${c.weight} pts`}
                    </span>
                  </div>
                  <div style={{ marginTop: 4, fontFamily: "ui-monospace, monospace", fontSize: 13, wordBreak: "break-all" }}>
                    {c.value}
                  </div>
                  <div style={{ marginTop: 4, color: "var(--muted)", fontSize: 13 }}>{c.detail}</div>
                  <div style={{ marginTop: 6, fontSize: 12, color: "var(--muted)" }}>
                    Source: {c.source}
                    {c.sourceUrl && (
                      <>
                        {" · "}
                        <a href={c.sourceUrl} target="_blank" rel="noreferrer">view ↗</a>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {/* Chart */}
          <h2 style={{ marginTop: 28, marginBottom: 12 }}>Price — last 7 days</h2>
          <section
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: 16,
            }}
          >
            <PriceChart data={result.chart} />
          </section>

          {/* Token facts + top holders */}
          <h2 style={{ marginTop: 28, marginBottom: 12 }}>On-chain facts</h2>
          <section
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: 16,
              fontSize: 14,
            }}
          >
            <div>Mint: <code>{result.mint}</code></div>
            <div>Decimals: {result.token.decimals ?? "n/a"}</div>
            <div>
              Supply:{" "}
              {result.token.supplyUi !== null
                ? result.token.supplyUi.toLocaleString()
                : result.token.supply ?? "n/a"}
            </div>
            <div>
              Mint authority:{" "}
              {result.token.mintAuthority ? (
                <code>{result.token.mintAuthority}</code>
              ) : (
                "null (renounced)"
              )}
            </div>
            <div>
              Freeze authority:{" "}
              {result.token.freezeAuthority ? (
                <code>{result.token.freezeAuthority}</code>
              ) : (
                "null (none)"
              )}
            </div>
            <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 6 }}>
              Source: Solana RPC ·{" "}
              <a href={`https://solscan.io/token/${result.mint}`} target="_blank" rel="noreferrer">
                Solscan ↗
              </a>
            </div>

            {result.topHolders.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <strong>Top holders</strong>
                <table style={{ width: "100%", marginTop: 8, borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ color: "var(--muted)", textAlign: "left" }}>
                      <th style={{ padding: "4px 8px 4px 0" }}>#</th>
                      <th style={{ padding: "4px 8px 4px 0" }}>Address</th>
                      <th style={{ padding: "4px 8px 4px 0", textAlign: "right" }}>Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.topHolders.map((h, i) => (
                      <tr key={h.address} style={{ borderTop: "1px solid var(--border)" }}>
                        <td style={{ padding: "4px 8px 4px 0" }}>{i + 1}</td>
                        <td style={{ padding: "4px 8px 4px 0" }}>
                          <a href={`https://solscan.io/account/${h.address}`} target="_blank" rel="noreferrer">
                            <code>{shortAddr(h.address)}</code>
                          </a>
                        </td>
                        <td style={{ padding: "4px 8px 4px 0", textAlign: "right" }}>
                          {h.pct.toFixed(2)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 6 }}>
                  Source: Solana RPC (getTokenLargestAccounts)
                </div>
              </div>
            )}
          </section>

          {/* Wallet balance */}
          <h2 style={{ marginTop: 28, marginBottom: 12 }}>Your wallet</h2>
          <section
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: 16,
            }}
          >
            {connected && publicKey ? (
              <div>
                <div style={{ fontSize: 14 }}>
                  Connected: <code>{publicKey.toBase58()}</code>
                </div>
                <button
                  type="button"
                  onClick={checkBalance}
                  disabled={balanceLoading}
                  style={{
                    marginTop: 10,
                    background: "var(--surface-2)",
                    border: "1px solid var(--border)",
                    color: "var(--text)",
                    borderRadius: 8,
                    padding: "8px 16px",
                  }}
                >
                  {balanceLoading ? "Checking…" : "Check my balance of this token"}
                </button>
                {balance !== null && (
                  <div style={{ marginTop: 10, fontSize: 14 }}>
                    Your balance: <strong>{balance}</strong>
                  </div>
                )}
              </div>
            ) : (
              <p style={{ margin: 0, color: "var(--muted)", fontSize: 14 }}>
                Connect a wallet (Phantom / Solflare) to check your balance of
                this token. Analysis works without a wallet.
              </p>
            )}
          </section>

          <p style={{ marginTop: 24, color: "var(--muted)", fontSize: 12 }}>
            Analyzed at {new Date(result.analyzedAt).toLocaleString()} · Data:
            CoinGecko API + Solana RPC · This is not financial advice.
            Always verify on Solscan before buying.
          </p>
        </div>
      )}

      <footer style={{ marginTop: 48, borderTop: "1px solid var(--border)", paddingTop: 16, color: "var(--muted)", fontSize: 12 }}>
        Built for the Long Tail Hackathon (CoinGecko API × Superteam, Solana) —
        AI Agents track. Price &amp; pool data: CoinGecko API. On-chain data:
        Solana RPC.
      </footer>
    </main>
  );
}
