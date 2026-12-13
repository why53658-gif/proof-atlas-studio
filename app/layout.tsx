import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "几何手札",
  description: "竞赛数学题库与几何专题练习",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
