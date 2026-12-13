import { buildSeoMetadata } from "@/lib/seo-metadata"
import type { Metadata } from "next"

export const metadata: Metadata = {
  ...buildSeoMetadata({
    title: "Марки транспорта",
    description: "Официальные логотипы и каталог марок легковых автомобилей, мотоциклов, грузовиков, спецтехники, водного и воздушного транспорта.",
    canonical: "/brands",
  }),
}

export default function BrandsLayout({ children }: { children: React.ReactNode }) {
  return children
}
