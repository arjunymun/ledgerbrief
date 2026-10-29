import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "LedgerBrief — Pre-Close Reconciliation & Client Exception Pipeline",
  description:
    "Deterministic Canadian SME pre-close intake, Stripe-to-bank reconciliation, HST/GST anomaly detection, grounded AI client briefs with programmatic numeric verification, HITL approval gates, webhook automation, and 25-case evals.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen bg-[#f8f7f4] font-sans text-[#111827] antialiased">
        {children}
      </body>
    </html>
  );
}
