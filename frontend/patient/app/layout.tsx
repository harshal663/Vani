import type { Metadata, Viewport } from "next";
import {
  EB_Garamond,
  Figtree,
  JetBrains_Mono,
  Noto_Sans_Devanagari,
} from "next/font/google";
import "../src/styles/tokens.css";
import "../src/styles/global.css";

const ebGaramond = EB_Garamond({
  subsets: ["latin"],
  weight: ["400", "500"],
  style: ["normal", "italic"],
  variable: "--font-eb-garamond",
  display: "swap",
});

const figtree = Figtree({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-figtree",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

const notoSansDevanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-devanagari",
  display: "swap",
});

export const metadata: Metadata = {
  title: "वाणी · Vani Clinic",
  description:
    "वाणी (Vani) — मराठी भाषेतील रुग्ण संवाद आणि औषध मार्गदर्शन सहाय्यक",
  manifest: "/manifest.json",
  icons: {
    icon: "/icons/vani-icon-192.svg",
    apple: "/icons/vani-icon-192.svg",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "वाणी · Vani Clinic",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#034f46",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="mr"
      className={`${ebGaramond.variable} ${figtree.variable} ${jetbrainsMono.variable} ${notoSansDevanagari.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
