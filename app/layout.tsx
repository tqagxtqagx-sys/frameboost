import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "FrameBoost — تحسين الفيديو بخصوصية",
  description:
    "مشروع تطبيق سطح مكتب لتحسين جودة الفيديو محليًا، بدون رفع أو معالجة سحابية.",
  openGraph: {
    title: "FrameBoost — تحسين الفيديو بخصوصية",
    description:
      "مشروع تطبيق سطح مكتب لتحسين جودة الفيديو محليًا، بدون رفع أو معالجة سحابية.",
    locale: "ar_SA",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "FrameBoost — تحسين الفيديو بخصوصية",
    description:
      "مشروع تطبيق سطح مكتب لتحسين جودة الفيديو محليًا، بدون رفع أو معالجة سحابية.",
  },
};

export const viewport: Viewport = {
  colorScheme: "dark light",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#071014" },
    { media: "(prefers-color-scheme: light)", color: "#eef3f5" },
  ],
};

const themeInitializer = `
(() => {
  try {
    const savedTheme = window.localStorage.getItem("frameboost-theme");
    if (savedTheme === "light" || savedTheme === "dark") {
      document.documentElement.dataset.theme = savedTheme;
    }
  } catch {}
})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitializer }} />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        {children}
      </body>
    </html>
  );
}
