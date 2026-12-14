import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Entregas · Winner Cakes",
  robots: { index: false, follow: false },
};

export default function EntregadorLayout({ children }: { children: React.ReactNode }) {
  return children;
}
