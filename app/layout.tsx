import type { Metadata } from "next";
import { NavProgress } from "@/components/NavProgress";
import { Zen_Maru_Gothic } from "next/font/google";
import "./globals.css";

// 2026-12-10: 書体は Zen Maru Gothic だけ（オルコネ調）
const jp = Zen_Maru_Gothic({ variable: "--font-jp", subsets: ["latin"], weight: ["400", "500", "700", "900"] });

export const metadata: Metadata = {
  title: "AI-REX Studio",
  description:
    "サイトのURLから、訴求軸・コピー・バナー・LPまでを作る。生成と同時に景表法・薬機法の表現チェックを通します。",
  // 社内向けツールなので検索結果には出さない
  robots: { index: false, follow: false },
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ja"
      className={`${jp.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <NavProgress />{children}</body>
    </html>
  );
}
