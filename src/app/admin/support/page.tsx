"use client"

export const dynamic = "force-dynamic"

import { useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import useSWR, { useSWRConfig } from "swr"
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Center,
  Divider,
  Grid,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
  UnstyledButton,
} from "@mantine/core"
import { useDebouncedValue } from "@mantine/hooks"
import { notifications } from "@mantine/notifications"
import {
  IconArrowBackUp,
  IconCheck,
  IconHeadset,
  IconMessageCircle,
  IconRefresh,
  IconRobot,
  IconSearch,
  IconSend,
  IconUserCheck,
} from "@tabler/icons-react"
import { SUPPORT_TICKET_STATUS, toneColor } from "@/lib/admin-status-tone"
import { SUPPORT_PLATFORM_SHORT } from "@/lib/support-platform"
import { fetchJson, getApiClientErrorMessage } from "@/lib/api-client"
import { AsyncErrorState } from "@/components/ui/AsyncStates"
import { formatAdminDateTimeShort } from "@/lib/admin-datetime"
import { hasUnreadSupport, supportUnreadUrl } from "@/lib/support-inbox"

type TicketListItem = {
  id: string
  subject: string
  status: string
  mode: string
  priority: string
  /* Откуда человек пишет: приложение, телефон или компьютер. */
  platform: string | null
  guest: { name: string | null; email: string | null; phone: string | null }
  user: { id: string; name: string | null; email: string | null; phone: string | null; telegramUsername: string | null } | null
  assignedTo: { id: string; name: string | null; email: string | null } | null
  lastMessage: { authorType: string; content: string; createdAt: string } | null
  messagesCount: number
  lastMessageAt: string
  lastReadByStaffAt: string | null
  createdAt: string
}

type TicketListResponse = {
  tickets: TicketListItem[]
  pagination: { page: number; pageSize: number; total: number; pages: number }
  counters: {
    unread: number
    byStatus: Record<string, number>
    byPriority: Record<string, number>
  }
}

type TicketMessage = {
  id: string
  authorType: string
  content: string
  metadata: string | null
  createdAt: string
  authorUser: { id: string; name: string | null; email: string | null } | null
}

type TicketDetail = TicketListItem & {
  guestName: string | null
  guestEmail: string | null
  guestPhone: string | null
  messages: TicketMessage[]
}

type TicketDetailResponse = { ticket: TicketDetail }

const STATUS_OPTIONS = [
  { value: "ALL", label: "Все" },
  { value: "UNREAD", label: "Непрочитанные" },
  { value: "WAITING_OPERATOR", label: "Ждут ответа" },
  { value: "IN_PROGRESS", label: "В работе" },
  { value: "OPEN", label: "Помощник" },
  { value: "CLOSED", label: "Закрытые" },
]

const PRIORITY_OPTIONS = [
  { value: "ALL", label: "Любой приоритет" },
  { value: "LOW", label: "Низкий" },
  { value: "NORMAL", label: "Обычный" },
  { value: "HIGH", label: "Высокий" },
  { value: "URGENT", label: "Срочный" },
]

/* Цвета берутся из общего словаря состояний: прежде «в работе» здесь было
   бирюзовым — цветом успеха, и обращение выглядело решённым, пока им ещё
   занимались. */
const STATUS_META: Record<string, { label: string; color: string }> = Object.fromEntries(
  Object.entries(SUPPORT_TICKET_STATUS).map(([key, descriptor]) => [
    key,
    { label: descriptor.label, color: toneColor(descriptor.tone) },
  ]),
)

const PRIORITY_META: Record<string, { label: string; color: string }> = {
  LOW: { label: "Низкий", color: "gray" },
  NORMAL: { label: "Обычный", color: "blue" },
  HIGH: { label: "Высокий", color: "orange" },
  URGENT: { label: "Срочный", color: "red" },
}



function authorLabel(message: TicketMessage) {
  if (message.authorType === "OPERATOR") return message.authorUser?.name || "Оператор"
  if (message.authorType === "AI") return "Помощник LeWheel"
  if (message.authorType === "SYSTEM") return "Система"
  return "Пользователь"
}

function contactLabel(ticket: TicketListItem | TicketDetail) {
  return ticket.user?.name || ticket.user?.email || ticket.guest.name || ticket.guest.email || ticket.guest.phone || "Гость"
}

export default function AdminSupportPage() {
  const searchParams = useSearchParams()
  const requestedStatus = searchParams.get("status")
  const status = STATUS_OPTIONS.find((option) => option.value === requestedStatus)?.value ?? "WAITING_OPERATOR"
  const { mutate } = useSWRConfig()
  const [priority, setPriority] = useState("ALL")
  const [query, setQuery] = useState("")
  const [debouncedQuery] = useDebouncedValue(query, 350)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, { text: string; snapshot: string }>>({})
  const draft = selectedId ? drafts[selectedId] : undefined
  const reply = draft?.text ?? ""
  const viewport = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)

  const setStatus = (value: string | null) => {
    if (!value || value === status) return
    const url = new URL(window.location.href)
    url.searchParams.set("status", value)
    window.history.replaceState(null, "", url)
  }

  const listUrl = useMemo(() => {
    const params = new URLSearchParams()
    if (status !== "ALL") params.set("status", status)
    if (priority !== "ALL") params.set("priority", priority)
    if (debouncedQuery) params.set("q", debouncedQuery)
    return `/api/admin/support?${params.toString()}`
  }, [status, priority, debouncedQuery])

  const list = useSWR<TicketListResponse>(listUrl, fetchJson, { refreshInterval: 8_000 })
  const detail = useSWR<TicketDetailResponse>(selectedId ? `/api/admin/support/${selectedId}` : null, fetchJson, {
    refreshInterval: 4_000,
  })

  const runAction = async (action: string, extra: Record<string, unknown> = {}) => {
    if (!selectedId || saving) return
    setSaving(true)
    try {
      await fetchJson(`/api/admin/support/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      })
      if (action === "MARK_READ" && draft && typeof extra.lastMessageAt === "string") {
        const snapshot = extra.lastMessageAt
        setDrafts(current => ({ ...current, [selectedId]: { ...current[selectedId], snapshot } }))
      }
      await Promise.allSettled([detail.mutate(), list.mutate(), mutate(supportUnreadUrl)])
    } catch (error) {
      void detail.mutate().catch(() => undefined)
      notifications.show({ color: "red", title: "Действие не выполнено", message: getApiClientErrorMessage(error, "Не удалось обновить обращение") })
    } finally {
      setSaving(false)
    }
  }

  const sendReply = async () => {
    if (!selectedId || !reply.trim() || saving || !draft || draft.snapshot !== ticket?.lastMessageAt) return
    setSaving(true)
    try {
      await fetchJson(`/api/admin/support/${selectedId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: reply.trim(), lastMessageAt: draft.snapshot }),
      })
      setDrafts(current => {
        const next = { ...current }
        delete next[selectedId]
        return next
      })
      await Promise.allSettled([detail.mutate(), list.mutate(), mutate(supportUnreadUrl)])
    } catch (error) {
      void detail.mutate().catch(() => undefined)
      notifications.show({ color: "red", title: "Ответ не отправлен", message: getApiClientErrorMessage(error, "Не удалось отправить ответ") })
    } finally {
      setSaving(false)
    }
  }

  const ticket = detail.data?.ticket
  const changed = Boolean(ticket && draft && draft.snapshot !== ticket.lastMessageAt)
  const counters = list.data?.counters

  return (
    <Box p={{ base: "sm", md: "md" }}>
      <Stack gap="md">
        <Card className="admin-workspace__hero" radius="md" p={{ base: "md", sm: "lg" }}>
          <Group justify="space-between" align="center" gap="md" wrap="wrap">
            <Group gap="sm" wrap="nowrap">
              <ThemeIcon variant="white" color="dark" size={48} radius="md"><IconHeadset size={25} /></ThemeIcon>
              <Stack gap={2}>
                <Title order={1} size="h2" c="white">Центр поддержки</Title>
                <Text size="sm" className="admin-workspace__hero-copy">Гостевые обращения, ответы помощника и живые операторы в одной очереди</Text>
              </Stack>
            </Group>
            <Group gap="xs">
              <Badge color="orange" variant="white" size="lg">Ждут: {counters?.byStatus.WAITING_OPERATOR || 0}</Badge>
              <Badge color="indigo" variant="white" size="lg">Непрочитано: {counters?.unread || 0}</Badge>
            </Group>
          </Group>
        </Card>

        <Paper withBorder radius="md" p="sm">
          <Stack gap="sm">
            <Select aria-label="Статус обращений" value={status} onChange={setStatus} data={STATUS_OPTIONS} allowDeselect={false} />
            <Group align="end" grow>
              <TextInput
                label="Поиск обращений"
                placeholder="Заказ, сообщение или контакт"
                leftSection={<IconSearch size={16} />}
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
              <Select label="Приоритет" data={PRIORITY_OPTIONS} value={priority} onChange={(value) => setPriority(value || "ALL")} />
              <Button variant="light" leftSection={<IconRefresh size={16} />} onClick={() => void list.mutate()}>Обновить</Button>
            </Group>
          </Stack>
        </Paper>

        <Grid gutter="md" align="stretch">
          <Grid.Col span={{ base: 12, lg: 4 }}>
            <Paper withBorder radius="md" h={{ base: 430, lg: 720 }}>
              {list.isLoading ? (
                <Center h="100%"><Loader /></Center>
              ) : list.error ? (
                <AsyncErrorState title="Не удалось загрузить обращения" onRetry={() => void list.mutate()} />
              ) : list.data?.tickets.length ? (
                <ScrollArea h="100%" type="auto">
                  <Stack gap={0}>
                    {list.data.tickets.map((item, index) => {
                      const statusMeta = STATUS_META[item.status] || STATUS_META.OPEN
                      const priorityMeta = PRIORITY_META[item.priority] || PRIORITY_META.NORMAL
                      const isUnread = hasUnreadSupport(item.status, item.messagesCount, item.lastMessageAt, item.lastReadByStaffAt)
                      return (
                        <UnstyledButton
                          key={item.id}
                          onClick={() => setSelectedId(item.id)}
                          disabled={saving}
                          bg={selectedId === item.id ? "var(--mantine-color-indigo-light)" : undefined}
                          p="md"
                          style={{ borderBottom: index < list.data!.tickets.length - 1 ? "1px solid var(--mantine-color-gray-2)" : undefined }}
                        >
                          <Stack gap={6}>
                            <Group justify="space-between" gap="xs" wrap="nowrap">
                              <Text fw={isUnread ? 800 : 650} lineClamp={1}>{contactLabel(item)}</Text>
                              <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>{formatAdminDateTimeShort(item.lastMessageAt)}</Text>
                            </Group>
                            <Text size="sm" fw={600} lineClamp={1}>{item.subject}</Text>
                            <Text size="xs" c="dimmed" lineClamp={2}>{item.lastMessage?.content || "Диалог ещё не начат"}</Text>
                            <Group gap={6}>
                              <Badge size="xs" color={statusMeta.color}>{statusMeta.label}</Badge>
                              {isUnread && <Badge size="xs" color="orange" variant="light">Новое</Badge>}
                              <Badge size="xs" variant="light" color={priorityMeta.color}>{priorityMeta.label}</Badge>
                              {/* Откуда пишут: один и тот же вопрос
                                  решается по-разному в приложении, на
                                  телефоне и за компьютером. Оператор
                                  спрашивал это первым сообщением. */}
                              {item.platform && SUPPORT_PLATFORM_SHORT[item.platform as keyof typeof SUPPORT_PLATFORM_SHORT] && (
                                <Badge size="xs" variant="light" color="cyan">
                                  {SUPPORT_PLATFORM_SHORT[item.platform as keyof typeof SUPPORT_PLATFORM_SHORT]}
                                </Badge>
                              )}
                              <Badge size="xs" variant="outline" color="gray">{item.messagesCount}</Badge>
                            </Group>
                          </Stack>
                        </UnstyledButton>
                      )
                    })}
                  </Stack>
                </ScrollArea>
              ) : (
                <Center h="100%"><Stack align="center" gap="xs"><IconMessageCircle size={38} color="gray" /><Text fw={700}>Очередь пуста</Text><Text size="sm" c="dimmed">Измените фильтр или дождитесь нового обращения.</Text></Stack></Center>
              )}
            </Paper>
          </Grid.Col>

          <Grid.Col span={{ base: 12, lg: 8 }}>
            {/* Высота фиксировалась в 640 пикселей и на телефоне тоже.

                На экране в 568 пикселей такой блок не помещался, а форма
                ответа лежит у его нижнего края: чтобы до неё добраться,
                надо было прокрутить страницу, но при фокусе в поле
                клавиатура занимает почти половину экрана и кнопка
                «Отправить» уходила под неё. Ответить клиенту с телефона
                было нельзя — при том что это ежедневная работа.

                На телефоне высота задаётся минимумом, а не жёстко: блок
                растёт под содержимое и прокручивается вместе со
                страницей. На широком экране остаётся как было — там две
                колонки, и фиксированная высота держит их вровень. */}
            <Paper withBorder radius="md" mih={{ base: 420 }} h={{ lg: 720 }} p="md">
              {!selectedId ? (
                <Center h="100%"><Text c="dimmed">Выберите обращение слева</Text></Center>
              ) : detail.isLoading ? (
                <Center h="100%"><Loader /></Center>
              ) : detail.error || !ticket ? (
                <AsyncErrorState title="Не удалось загрузить диалог" onRetry={() => void detail.mutate().catch(() => undefined)} />
              ) : (
                <Stack h="100%" gap="sm">
                  <Group justify="space-between" align="flex-start" wrap="wrap">
                    <Stack gap={4}>
                      <Group gap="xs"><Title order={3}>{ticket.subject}</Title><Badge color={STATUS_META[ticket.status]?.color || "gray"}>{STATUS_META[ticket.status]?.label || ticket.status}</Badge></Group>
                      <Text size="sm" c="dimmed">
                        {ticket.user?.email || ticket.guestEmail || ticket.guestPhone || "Контакт ещё не указан"}
                        {ticket.user?.telegramUsername ? ` · @${ticket.user.telegramUsername}` : ""}
                      </Text>
                    </Stack>
                    <Group gap="xs">
                      <Select
                        size="xs"
                        w={140}
                        aria-label="Приоритет обращения"
                        data={PRIORITY_OPTIONS.filter((item) => item.value !== "ALL")}
                        value={ticket.priority}
                        onChange={(value) => value && void runAction("SET_PRIORITY", { priority: value })}
                      />
                      <Tooltip label="Обновить"><ActionIcon variant="light" size="lg" aria-label="Обновить переписку по обращению" onClick={() => void detail.mutate().catch(() => undefined)}><IconRefresh size={17} /></ActionIcon></Tooltip>
                    </Group>
                  </Group>

                  <Group gap="xs">
                    {ticket.status === "CLOSED" ? (
                      <Button size="xs" variant="light" leftSection={<IconArrowBackUp size={15} />} loading={saving} onClick={() => void runAction("REOPEN")}>Открыть снова</Button>
                    ) : (
                      <>
                        <Button size="xs" leftSection={<IconUserCheck size={15} />} loading={saving} onClick={() => void runAction("TAKE_OVER")}>Взять диалог</Button>
                        <Button size="xs" color="indigo" variant="light" leftSection={<IconRobot size={15} />} loading={saving} onClick={() => void runAction("RELEASE_TO_AI")}>Вернуть помощнику</Button>
                        <Button size="xs" color="gray" variant="light" leftSection={<IconCheck size={15} />} loading={saving} onClick={() => void runAction("CLOSE")}>Закрыть</Button>
                      </>
                    )}
                  </Group>
                  <Divider />

                  <ScrollArea key={ticket.id} viewportRef={viewport}
                    h={{ base: "clamp(200px, 44dvh, 460px)", lg: "auto" }} flex={{ base: "0 0 auto", lg: 1 }} style={{ minHeight: 0 }} type="auto" offsetScrollbars>
                    <Stack gap="sm" pr="xs">
                      {ticket.messages.map((message) => {
                        const staff = message.authorType === "OPERATOR" || message.authorType === "AI"
                        const system = message.authorType === "SYSTEM"
                        return (
                          <Box key={message.id} ml={staff ? "auto" : 0} mr={!staff && !system ? "auto" : 0} maw={system ? "100%" : "82%"} w={system ? "100%" : undefined}>
                            <Paper
                              withBorder={!system}
                              radius="md"
                              p="sm"
                              bg={system ? "var(--mantine-color-gray-1)" : staff ? "var(--mantine-color-indigo-light)" : "white"}
                            >
                              <Group justify="space-between" gap="md" mb={4}>
                                <Text size="xs" fw={700} c={system ? "dimmed" : staff ? "indigo" : "dark"}>{authorLabel(message)}</Text>
                                <Text size="xs" c="dimmed">{formatAdminDateTimeShort(message.createdAt)}</Text>
                              </Group>
                              <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>{message.content}</Text>
                            </Paper>
                          </Box>
                        )
                      })}
                    </Stack>
                  </ScrollArea>

                  {ticket.status !== "CLOSED" && (changed || hasUnreadSupport(ticket.status, ticket.messages.length, ticket.lastMessageAt, ticket.lastReadByStaffAt)) && (
                    <Group justify="space-between" gap="xs">
                      <Text size="sm" fw={600} c="orange.8">{changed ? "Диалог обновился. Проверьте ответ перед отправкой." : "Есть непрочитанные сообщения"}</Text>
                      <Button variant="subtle" size="xs" onClick={() => viewport.current?.scrollTo({ top: viewport.current.scrollHeight })}>К последнему</Button>
                      <Button size="xs" color="teal" variant="light" loading={saving}
                        onClick={() => void runAction("MARK_READ", { lastMessageAt: ticket.lastMessageAt })}>
                        Прочитано
                      </Button>
                    </Group>
                  )}
                  {ticket.status === "CLOSED" ? (
                    <Alert color="gray" title="Обращение закрыто">Откройте его снова, чтобы продолжить переписку.</Alert>
                  ) : (
                    /* Кнопка уходит под поле, а не жмётся рядом: с запретом
                       переноса поле ответа и «Отправить» делили одну строку,
                       и на узком экране полю оставалось около ста сорока
                       пикселей — писать ответ клиенту в такое поле нельзя. */
                    <Group align="flex-end" gap="xs" wrap="wrap">
                      <Textarea
                        style={{ flex: 1, minWidth: 220 }}
                        autosize
                        minRows={2}
                        maxRows={5}
                        label="Ответ пользователю"
                        placeholder="Напишите понятный пошаговый ответ…"
                        value={reply}
                        readOnly={saving}
                        onChange={event => {
                          const text = event.currentTarget.value
                          setDrafts(current => {
                            const next = { ...current }
                            if (text) next[ticket.id] = { text, snapshot: current[ticket.id]?.snapshot ?? ticket.lastMessageAt }
                            else delete next[ticket.id]
                            return next
                          })
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) void sendReply()
                        }}
                      />
                      <Button h={54} leftSection={<IconSend size={17} />} loading={saving} disabled={!reply.trim() || changed} onClick={() => void sendReply()}>Отправить</Button>
                    </Group>
                  )}
                </Stack>
              )}
            </Paper>
          </Grid.Col>
        </Grid>
      </Stack>
    </Box>
  )
}
