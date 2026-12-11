import type { Metadata } from "next";
import "./globals.css";
import { WalletProvider } from "@/components/WalletProvider";

export const metadata: Metadata = {
  title: "Solana Token Due-Diligence Agent",
  description:
    "Paste a Solana mint address and get a live GO / CAUTION / NO-GO verdict with evidence — powered by CoinGecko API and Solana RPC.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}
