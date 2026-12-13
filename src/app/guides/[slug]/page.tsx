import Link from "next/link"
import { notFound } from "next/navigation"
import { Anchor, Button, Card, Container, Group, SimpleGrid, Stack, Text, Title } from "@mantine/core"
import { buyerGuides } from "@/lib/buyer-guides"
import { marketGuides, modelGuide } from "@/lib/market-guides"
import { buildSeoMetadata } from "@/lib/seo-metadata"
import { absoluteUrl } from "@/lib/site-url"
import StructuredData from "@/components/seo/StructuredData"

export const dynamic = "force-dynamic"
type Props = { params: Promise<{ slug: string }> }
const rub = (price: number) => price.toLocaleString("ru-RU") + " ₽"

async function resolveGuide(slug: string) {
  const guide = buyerGuides.find(g => g.slug === slug)
  const report = guide ? null : await modelGuide(slug)
  if (!guide && !report) notFound()
  const title = report ? `${report.car} из ${report.origin} — цены и пробег по годам выпуска` : guide!.title
  const description = report
    ? `Медиана цены с комиссией — ${rub(report.all.price)}. В выборке ${report.all.size} лотов. Сравните годы выпуска и пробеги. Доставка и таможенные платежи отдельно.`
    : guide!.description
  return { title, description, guide, report, canonical: "/guides/" + slug }
}

export async function generateMetadata({ params }: Props) {
  const { title, description, guide, canonical } = await resolveGuide((await params).slug)
  return buildSeoMetadata({ title, description, canonical, image: "/share/" + (guide?.cover || "auctions") + ".jpg" })
}

export default async function GuidePage({ params }: Props) {
  const { slug } = await params
  const { title, description, guide, report, canonical } = await resolveGuide(slug)
  const related = (await marketGuides()).filter(m => m.slug !== slug && (!report || m.country === report.country)).slice(0, 4)
  return <Container size="md" py="xl">
    <Stack gap="lg">
      <Anchor component={Link} href="/guides">← Все гиды и обзоры цен</Anchor>
      <Title order={1} style={{ fontSize: "clamp(26px, 4vw, 40px)" }}>{title}</Title>
      <Text size="lg">{description}</Text>
      {report && <>
        <Card withBorder radius="lg" p="lg">
          <Text size="sm" c="dimmed">Центральные 50% предложений · {new Date().toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })}</Text>
          <Text fw={800} size="xl">{rub(report.all.low)} – {rub(report.all.high)}</Text>
          <Text size="sm" mt="sm">Это ориентир по открытым лотам LeWheel. Фактическая сумма сделки может отличаться. В карточке лота можно рассчитать доставку, пошлину и утильсбор.</Text>
        </Card>
        <Title order={2} size="h3">Как меняются цена и пробег по годам</Title>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {report.years.map(y => <Card key={y.year} withBorder radius="md">
            <Group justify="space-between"><Title order={3}>{y.year} год</Title><Text size="sm">Лотов · {y.size}</Text></Group>
            <Text fw={700} size="lg" mt="xs">{rub(y.price)}</Text>
            <Text size="sm" c="dimmed">Медиана цены с комиссией</Text>
            <Text size="sm" my="sm">{y.mileage ? `Медиана пробега — ${y.mileage.toLocaleString("ru-RU")} км по ${y.mileageCount} лотам` : "Мало данных о пробеге"}</Text>
            <Anchor component={Link} prefetch={false} href={"/auctions/" + y.example.id}>Пример за {rub(y.example.finalPrice)} →</Anchor>
          </Card>)}
        </SimpleGrid>
        <Text size="sm" c="dimmed">Источник — действующие предложения в каталоге аукционов LeWheel с указанной ценой. Общая выборка включает все годы. Отдельно показываем годы и пробеги с пятью и более наблюдениями. Нулевые пробеги пропускаем. Медиана делит ряд пополам. Различия могут зависеть от комплектации и состояния.</Text>
        <Anchor component={Link} href="/guides/stoimost-privoza">Как посчитать полную стоимость привоза</Anchor>
      </>}
      {guide?.questions.map(([question, answer]) => <section key={question}>
        <Title order={2} size="h3">{question}</Title>
        <Text mt="xs" lh={1.75}>{answer}</Text>
      </section>)}
      <Card withBorder radius="lg" p="lg">
        <Title order={2} size="h3">Сохраните подходящие варианты</Title>
        <Text my="sm">Зарегистрируйтесь через Telegram, чтобы добавлять объявления в избранное и возвращаться к ним из личного кабинета.</Text>
        <Group>
          <Button component={Link} href={"/auth/signup?callbackUrl=" + encodeURIComponent(canonical)}>Зарегистрироваться</Button>
          <Anchor component={Link} href={guide?.href || "/auctions"}>{guide?.action || "Открыть аукционы"} →</Anchor>
        </Group>
      </Card>
      <Title order={2} size="h3">Смотрите также</Title>
      <Stack gap="xs">
        {related.map(m => <Anchor component={Link} prefetch={false} key={m.slug} href={"/guides/" + m.slug}>{m.car} из {m.origin} · цены по годам</Anchor>)}
        {buyerGuides.filter(g => g.slug !== slug && !(report && g.slug === "stoimost-privoza")).map(g => <Anchor component={Link} key={g.slug} href={"/guides/" + g.slug}>{g.title}</Anchor>)}
      </Stack>
      <StructuredData data={[
        { "@context": "https://schema.org", "@type": "Article", headline: title, description, mainEntityOfPage: absoluteUrl(canonical),
          author: { "@type": "Organization", name: "LeWheel", url: absoluteUrl("/") } },
        { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [["Главная", "/"], ["Гиды", "/guides"], [title, canonical]].map(([name, path], i) => ({
          "@type": "ListItem", position: i+1, name, item: absoluteUrl(path),
        })) },
      ]} />
    </Stack>
  </Container>
}
