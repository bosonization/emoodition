import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "eMoodition",
  description: "Registration-free mini chat mock app",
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
