"use client"

import { Badge, Button, Group, Paper, ScrollArea, Stack, Text, ThemeIcon } from "@mantine/core"
import { IconBuildingWarehouse, IconChartBar, IconGavel, IconBrandTelegram, IconHeadset, IconLayoutDashboard, IconUsers, IconMessages, IconGasStation, IconDatabase } from "@tabler/icons-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import useSWR from "swr"
import { fetchJson } from "@/lib/api-client"
import { supportUnreadUrl } from "@/lib/support-inbox"

const ADMIN_SECTIONS = [
  { href: "/admin", label: "Обзор", icon: IconLayoutDashboard, match: (pathname: string) => pathname === "/admin" },
  { href: "/admin/users", label: "Пользователи", icon: IconUsers, match: (pathname: string) => pathname.startsWith("/admin/users") },
  { href: "/moderation", label: "Модерация", icon: IconGavel, match: (pathname: string) => pathname.startsWith("/moderation") },
  { href: "/admin/auctions", label: "Аукционы", icon: IconGavel, match: (pathname: string) => pathname.startsWith("/admin/auctions") },
  { href: "/admin/partners", label: "Партнёры", icon: IconBuildingWarehouse, match: (pathname: string) => pathname.startsWith("/admin/partners") },
  { href: "/admin/support", label: "Поддержка", icon: IconHeadset, match: (pathname: string) => pathname.startsWith("/admin/support") },
  /* Переписки, отзывы, уведомления, контакты бота, заявки на запчасти. */
  { href: "/admin/records", label: "Данные", icon: IconDatabase, match: (pathname: string) => pathname.startsWith("/admin/records") },
  { href: "/admin/forum", label: "Форум", icon: IconMessages, match: (pathname: string) => pathname.startsWith("/admin/forum") },
  { href: "/admin/fuel", label: "АЗС и топливо", icon: IconGasStation, match: (pathname: string) => pathname.startsWith("/admin/fuel") },
  { href: "/admin/traffic", label: "Посещаемость", icon: IconChartBar, match: (pathname: string) => pathname.startsWith("/admin/traffic") },
  { href: "/admin/telegram", label: "Рассылка", icon: IconBrandTelegram, match: (pathname: string) => pathname.startsWith("/admin/telegram") },
]

type AdminWorkspaceNavigationProps = {
  canManageUsers?: boolean
}

/** Persistent workspace navigation so an administrator never has to return to the overview just to change context. */
export default function AdminWorkspaceNavigation({ canManageUsers = true }: AdminWorkspaceNavigationProps) {
  const pathname = usePathname() || ""
  const sections = canManageUsers ? ADMIN_SECTIONS : ADMIN_SECTIONS.filter((section) => section.href === "/moderation")
  const { data } = useSWR<{ unread: number }>(canManageUsers ? supportUnreadUrl : null, fetchJson, { refreshInterval: 15_000 })
  const unread = data?.unread ?? 0
  const unreadLabel = `Поддержка, непрочитанных обращений: ${unread}`
  const unreadHref = "/admin/support?status=UNREAD"
  const unreadBadge = <Badge size="xs" color="orange" autoContrast radius="sm" aria-hidden="true">{unread > 99 ? "99+" : unread}</Badge>

  return (
    <Paper withBorder radius="md" p="xs" mb="sm" className="admin-workspace-navigation" aria-label="Разделы администрирования">
      <Group justify="space-between" gap="sm" wrap="wrap" px="xs" pb={4}>
        <Group gap="xs" wrap="nowrap">
          <ThemeIcon variant="light" color="grape" size={28} radius="md"><IconLayoutDashboard size={15} /></ThemeIcon>
          <Stack gap={0}>
            <Text size="xs" fw={800} tt="uppercase" c="dimmed">Рабочее пространство</Text>
            <Text size="xs" c="dimmed">Все ключевые очереди — в один переход</Text>
          </Stack>
        </Group>
        {canManageUsers && unread > 0 && (
          <Button
            component={Link}
            href={unreadHref}
            aria-label={unreadLabel}
            aria-current={pathname.startsWith("/admin/support") ? "page" : undefined}
            hiddenFrom="sm"
            variant="light"
            color="orange"
            size="xs"
            leftSection={<IconHeadset size={15} />}
            rightSection={unreadBadge}
          >
            Поддержка
          </Button>
        )}
      </Group>
      {/* Полоса прокрутки видима на телефоне.

        Десять разделов занимают около тысячи ста пикселей, на экране
        помещаются два с половиной. Скрытая полоса не подсказывала, что
        справа есть ещё восемь, — «Поддержка» и «Рассылка» выглядели
        отсутствующими вовсе. */}
      <ScrollArea type="auto" scrollbarSize={6} offsetScrollbars>
        <Group gap={6} wrap="nowrap" px="xs" pb={2}>
          {sections.map((section) => {
            const Icon = section.icon
            const active = section.match(pathname)
            const hasUnread = section.href === "/admin/support" && unread > 0
            return (
              <Button
                key={section.href}
                component={Link}
                href={hasUnread ? unreadHref : section.href}
                variant={active ? "filled" : "subtle"}
                color={active ? "indigo" : "gray"}
                className="admin-workspace-navigation__item"
                data-active={active || undefined}
                size="xs"
                leftSection={<Icon size={15} />}
                rightSection={hasUnread ? unreadBadge : undefined}
                aria-label={hasUnread ? unreadLabel : undefined}
                aria-current={active ? "page" : undefined}
                visibleFrom={hasUnread ? "sm" : undefined}
              >
                {section.label}
              </Button>
            )
          })}
        </Group>
      </ScrollArea>
    </Paper>
  )
}
