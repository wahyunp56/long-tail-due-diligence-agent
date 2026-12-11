# Solana Token Due-Diligence Agent

Paste a Solana mint address → the agent checks it **live** and returns a
**GO / CAUTION / NO-GO** verdict with a 0–100 score and evidence for every
check. Built from scratch (no starter/template) for the **Long Tail
Hackathon (CoinGecko API × Superteam, Solana), AI Agents track**.

Live demo: _deploy URL goes here after Vercel deploy_

Demo video: _link menyusul setelah upload YouTube_

## Screenshots

![SOL analysis — CAUTION 100/100](public/screenshots/sol.png)

![USDC analysis — CAUTION 58/100, known-issuer WARNs](public/screenshots/usdc.png)

![Homepage](public/screenshots/home.png)

## What it checks (all live, no mocks)

| Check | Source | Rule |
|---|---|---|
| Mint authority renounced | Solana RPC `getAccountInfo` | pass = null (25 pts) |
| Freeze authority removed | Solana RPC `getAccountInfo` | pass = null (15 pts) |
| Largest holder share | Solana RPC `getTokenLargestAccounts` | pass < 10%, warn 10–25%, fail > 25% (15 pts) |
| Top 10 holders share | Solana RPC `getTokenLargestAccounts` | pass < 30%, warn 30–50%, fail > 50% (10 pts) |
| Largest pool liquidity | CoinGecko API (onchain) | pass > $100k, warn $10k–$100k, fail < $10k (15 pts) |
| Largest pool age | CoinGecko API (onchain) | pass > 30 days, warn 7–30 days, fail < 7 days (10 pts) |
| 24h volume vs market cap | CoinGecko API (`simple/token_price`) | pass > 5%, warn 1–5%, fail < 1% (10 pts) |

**Score:** earned points ÷ points of checks that actually returned data × 100.
Checks that return no data are marked **unavailable** and excluded from the
score — never filled in with invented numbers.
**Verdict:** GO ≥ 70 · CAUTION 40–69 · NO-GO < 40. **Coverage guard:** if
fewer than 4 of the 7 checks return live data, the verdict is capped at
CAUTION even when the score is ≥ 70, so a thin-data result can never read
as a confident GO.
**Known-issuer note:** a held mint/freeze authority is a FAIL for an
anonymous token, but only a WARN (partial points) when the authority
belongs to a verified fiat-backed stablecoin issuer — currently USDC/Circle
only, verified live via Solana RPC. Freeze-authority WARN earns half points
(7/15), like every other WARN.

## How CoinGecko API is used

All CoinGecko calls happen **server-side only**, in `app/api/analyze/route.ts`
via `lib/analyze.ts`. The browser never calls CoinGecko, so the API key is
never exposed.

- **Public endpoints (no key needed, always run):**
  - `GET /simple/token_price/solana` — price, market cap, 24h volume, 24h change (one address per request)
  - `GET /coins/solana/contract/{mint}` — maps a mint to a CoinGecko coin id
  - `GET /coins/{id}/market_chart?vs_currency=usd&days=7` — 7-day price history for the chart
- **Onchain endpoints (Analyst API key):**
  - `GET /onchain/networks/solana/tokens/{mint}`
  - `GET /onchain/networks/solana/tokens/{mint}/pools`
  - The onchain endpoints are **always attempted first**, with the key if
    configured and without it if not. A `200` response is used as real data
    (a cached response can be returned for popular tokens even without a
    key); a `401` is reported as **"unavailable — Analyst API key required"**,
    never as fake data. Set `COINGECKO_KEY_TYPE=pro` to use the
    `x-cg-pro-api-key` header instead of `x-cg-demo-api-key`.

Every place CoinGecko data is shown carries the attribution
"Data: CoinGecko API", plus a link to the token's CoinGecko page when one exists.

## How Solana is used

- **Solana RPC** (`https://api.mainnet-beta.solana.com`, override with
  `SOLANA_RPC_URL`): `getAccountInfo` (mint authority / freeze authority /
  decimals / supply), `getTokenSupply`, `getTokenLargestAccounts` (holder
  concentration). All server-side.
- **Wallet (optional):** Phantom & Solflare via
  `@solana/wallet-adapter-react`. Connecting is optional — analysis works
  without a wallet. When connected, "Check my balance of this token" reads
  the wallet's token accounts (`getTokenAccountsByOwner`) for the analyzed mint.

## Setup

```bash
npm install
cp .env.example .env.local   # optional: add COINGECKO_API_KEY to unlock onchain checks
npm run dev                  # http://localhost:3000
```

Without `COINGECKO_API_KEY` the app still works: the two onchain checks show
as "unavailable" and the score is computed from the remaining checks.

## Scripts

- `npm run dev` — dev server
- `npm run build` — production build
- `npm start` — serve the production build

## API

```
GET /api/analyze?mint=<solana mint address>
```

Returns JSON: token facts, price/market data, 7-day chart points, onchain pool
info, top holders, per-check evidence, score, and verdict. `400` for an
invalid mint, `502` if the upstream analysis fails. Rate-limit (429) responses
from CoinGecko are surfaced as warnings, not hidden.

## Deploy (Vercel)

No `vercel.json` is needed — this is a standard Next.js App Router app.

1. Import the repo in Vercel (Framework Preset: Next.js).
2. Set env vars (optional): `COINGECKO_API_KEY`, `COINGECKO_KEY_TYPE`
   (`demo`/`pro`), `SOLANA_RPC_URL`.
3. Deploy. No build settings to change (`npm run build`).

## Disclaimer

This tool shows live on-chain and market data with transparent rules. It is
not financial advice. Always verify on Solscan before buying anything.
