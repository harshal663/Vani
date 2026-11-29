import type { Metadata } from 'next';
import {
  EB_Garamond,
  Figtree,
  JetBrains_Mono,
  Noto_Sans_Devanagari,
} from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/Providers';

const ebGaramond = EB_Garamond({
  subsets: ['latin'],
  weight: ['400', '500'],
  style: ['normal', 'italic'],
  variable: '--font-eb-garamond',
  display: 'swap',
});

const figtree = Figtree({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-figtree',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

const notoSansDevanagari = Noto_Sans_Devanagari({
  subsets: ['devanagari'],
  weight: ['400', '500', '600'],
  variable: '--font-devanagari',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Vani Clinical — Doctor Queue & Voice Prescribing',
  description:
    'Calm editorial clinical dashboard for outpatient queue management and voice-assisted prescription verification.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${ebGaramond.variable} ${figtree.variable} ${jetbrainsMono.variable} ${notoSansDevanagari.variable}`}
    >
      <body className="bg-[var(--canvas)] text-[var(--ink)] antialiased selection:bg-[var(--brand)] selection:text-[var(--ink)]">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
