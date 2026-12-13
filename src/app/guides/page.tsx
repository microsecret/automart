import Link from "next/link"
import { Anchor, Badge, Card, Container, Group, SimpleGrid, Stack, Text, Title } from "@mantine/core"
import { buyerGuides } from "@/lib/buyer-guides"
import { marketGuides } from "@/lib/market-guides"
import { buildSeoMetadata } from "@/lib/seo-metadata"
import { absoluteUrl } from "@/lib/site-url"
import StructuredData from "@/components/seo/StructuredData"

export const dynamic = "force-dynamic"
export const metadata = buildSeoMetadata({
  title: "Как выбрать, проверить и продать авто — гиды и цены по моделям",
  description: "Сравните цены и пробеги по годам выпуска. Узнайте, как проверить VIN, оценить машину и рассчитать расходы на привоз.",
  canonical: "/guides", image: "/share/buy.jpg",
})

export default async function Guides() {
  const models = await marketGuides()
  const countries = [...new Set(models.map(m => m.origin))]
  return <Container size="xl" py="xl">
    <Stack gap="xl">
      <div>
        <Text c="teal" fw={700} size="sm">LeWheel / Гиды</Text>
        <Title order={1} mt="xs">Как выбрать и продать автомобиль</Title>
        {models.length > 0 && <Anchor component={Link} href="#models">Сравнить цены по моделям ↓</Anchor>}
      </div>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
        {buyerGuides.map(g => <Card key={g.slug} component={Link} href={"/guides/" + g.slug} withBorder radius="lg" padding="lg">
          <div aria-hidden="true" style={{ height: 128, margin: "calc(-1 * var(--mantine-spacing-lg)) calc(-1 * var(--mantine-spacing-lg)) 0", background: "center 54% / cover url(/share/" + g.cover + ".jpg)" }} />
          <Title order={2} size="h4" mt="md">{g.title}</Title>
          <Text size="sm" c="dimmed" mt="xs">{g.description}</Text>
        </Card>)}
      </SimpleGrid>
      {models.length > 0 && <section id="models" style={{ scrollMarginTop: 100 }}>
        <Title order={2}>Цены и пробеги по моделям</Title>
        <Text c="dimmed" mt="xs">В обзоре от 25 лотов. Цена включает комиссию. Доставка, пошлина и утильсбор рассчитываются отдельно.</Text>
        <Group mt="md">{countries.map(origin => <Anchor key={origin} href={"#country-" + models.find(m => m.origin === origin)?.country}>Из {origin}</Anchor>)}</Group>
        {countries.map(origin => {
          const group = models.filter(m => m.origin === origin)
          return <section key={origin} id={"country-" + group[0].country} style={{ scrollMarginTop: 100 }}>
            <Title order={3} mt="xl" mb="sm">Автомобили из {origin}</Title>
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="xs">
              {group.map(m => <Card component={Link} key={m.slug} href={"/guides/" + m.slug} prefetch={false} withBorder radius="md" p="sm">
                <Group justify="space-between" wrap="nowrap">
                  <Text fw={600} size="sm">{m.car}</Text><Badge variant="light" style={{ flexShrink: 0 }}>Лотов · {m.count}</Badge>
                </Group>
              </Card>)}
            </SimpleGrid>
          </section>
        })}
      </section>}
      <StructuredData data={{ "@context": "https://schema.org", "@type": "ItemList",
        itemListElement: [...buyerGuides, ...models].map((g, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl("/guides/" + g.slug) })),
      }} />
    </Stack>
  </Container>
}
