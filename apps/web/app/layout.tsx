import "@minuform/ui/shell.css";
import { DisplayAppearance } from "./appearance";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Minuform",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><DisplayAppearance />{children}</body>
    </html>
  );
}
