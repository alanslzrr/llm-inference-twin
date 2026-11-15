import type { ReactNode } from "react";
import "./tokens.css";
import "./fonts/fonts.css";
import "./globals.css";
export const metadata = {
  title: "Inference Twin",
  description: "Panel del gemelo digital del servicio local de inferencia.",
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body data-ui="">{children}</body>
    </html>
  );
}
