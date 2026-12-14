import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Cartão fidelidade · Winner Cakes",
  description: "Veja quantos selos você já tem no cartão fidelidade da Winner Cakes.",
  openGraph: {
    title: "Cartão fidelidade · Winner Cakes",
    description: "Cada pedido vale um selo. Complete o cartão e ganhe um presente.",
    images: [{ url: "/brand/winner-og.jpg", width: 1200, height: 630 }],
  },
};

export default function FidelidadeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
