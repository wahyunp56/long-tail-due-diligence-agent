"use client";

import { useMemo } from "react";

/** Minimal hand-rolled SVG line chart — no heavy chart library. */
export function PriceChart({ data }: { data: { t: number; price: number }[] }) {
  const { points, min, max } = useMemo(() => {
    if (data.length < 2) return { points: "", min: 0, max: 0 };
    const prices = data.map((d) => d.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const span = max - min || 1;
    const w = 720;
    const h = 220;
    const pad = 12;
    const pts = data
      .map((d, i) => {
        const x = pad + (i / (data.length - 1)) * (w - pad * 2);
        const y = pad + (1 - (d.price - min) / span) * (h - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    return { points: pts, min, max };
  }, [data]);

  if (data.length < 2) {
    return (
      <p style={{ color: "var(--muted)" }}>
        No 7-day price history available from CoinGecko for this token.
      </p>
    );
  }

  const up = data[data.length - 1].price >= data[0].price;
  const color = up ? "var(--green)" : "var(--red)";
  const first = new Date(data[0].t).toLocaleDateString();
  const last = new Date(data[data.length - 1].t).toLocaleDateString();

  return (
    <div>
      <svg
        viewBox="0 0 720 220"
        width="100%"
        role="img"
        aria-label="7-day price chart"
        style={{ display: "block" }}
      >
        <polyline
          points={points}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          color: "var(--muted)",
          fontSize: 12,
        }}
      >
        <span>
          {first} · low ${min.toLocaleString(undefined, { maximumFractionDigits: 6 })}
        </span>
        <span>
          {last} · high ${max.toLocaleString(undefined, { maximumFractionDigits: 6 })}
        </span>
      </div>
      <p style={{ color: "var(--muted)", fontSize: 12, margin: "4px 0 0" }}>
        Data: CoinGecko API — 7-day market chart (USD)
      </p>
    </div>
  );
}
