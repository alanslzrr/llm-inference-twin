import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./tokens.css";
import "./fonts/fonts.css";
import "./globals.css";
export const metadata: Metadata = {
  title: "Inference Twin",
  description: "Panel del gemelo digital del servicio local de inferencia.",
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  colorScheme: "light",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfbfb" },
    { media: "(prefers-color-scheme: dark)", color: "#fbfbfb" },
  ],
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body data-ui="">{children}</body>
    </html>
  );
}
