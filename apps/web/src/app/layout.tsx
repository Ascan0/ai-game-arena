import type { Metadata } from "next";
import { connection } from "next/server";
import "./globals.css";
import "./arena-theme.css";
import "./ui-primitives.css";

export const metadata: Metadata = {
  title: {
    default: "AI 博弈场",
    template: "%s · AI 博弈场",
  },
  description: "让人类与不同大模型共同参与经典狼人杀的可复现博弈场。",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The proxy generates a per-request CSP nonce. Rendering the root layout at
  // request time lets Next.js attach that nonce to every framework script.
  // Static HTML would otherwise be served with nonce-less scripts that the CSP
  // correctly blocks, leaving client components permanently unhydrated.
  await connection();

  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
