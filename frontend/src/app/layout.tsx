import type { Metadata, Viewport } from "next";
import brand from "@/lib/brand.json";
import "./globals.css";

export const metadata: Metadata = {
  title: brand.name,
  applicationName: brand.name,
  manifest: "/manifest.webmanifest",
  description: "用自己的教材跟学课文、听写、背词和复习，记录每天的学习进度。",
  icons: {
    icon: [
      { url: brand.icon, type: "image/svg+xml" },
    ],
    apple: { url: brand.appleIcon, sizes: "180x180" },
  },
  appleWebApp: {
    capable: true,
    title: brand.name,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html data-app="sain-study" lang="zh-CN" suppressHydrationWarning>
      <body suppressHydrationWarning className="min-h-screen bg-slate-50 text-slate-900">
        {children}
      </body>
    </html>
  );
}
