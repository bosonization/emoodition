import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "eMoodition",
  description: "Registration-free realtime mini chat powered by Supabase",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
