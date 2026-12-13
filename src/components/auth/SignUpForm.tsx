"use client"

import { searchSignup } from "@/lib/search-entry"
import { useEffect, useState } from "react"
import Link from "next/link"
import { Alert, Anchor, Button, Group, Paper, Stack, Text, ThemeIcon } from "@mantine/core"
import { IconAt, IconBrandTelegram, IconCircleCheck, IconLock, IconPhone } from "@tabler/icons-react"
import { resolveSignInCallback } from "@/lib/signin-reason"

const STEPS = [
  { icon: IconPhone, title: "Подтвердите телефон", text: "Отправьте свой контакт одной кнопкой" },
  { icon: IconAt, title: "Укажите почту", text: "Она понадобится для входа на сайт" },
  { icon: IconLock, title: "Придумайте пароль", text: "Минимум 8 символов — хранится только хэш" },
]

export default function SignUpForm() {
  const [callbackUrl, setCallbackUrl] = useState("/dashboard")
  const [start, setStart] = useState("register")
  const botUsername = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME

  useEffect(() => {
    try {
      if (searchSignup(sessionStorage.getItem("lewheel-analytics-attribution-v1"))) setStart("register_search")
    } catch { /* Private browsing can disable storage. */ }
    const params = new URLSearchParams(window.location.search)
    setCallbackUrl(resolveSignInCallback(params.get("callbackUrl"), window.location.origin) ?? "/dashboard")
  }, [])

  return (
    <Stack gap="md">
      <Alert color="indigo" variant="light" radius="md" icon={<IconBrandTelegram size={18} />}>
        Регистрация проходит в официальном Telegram-боте LeWheel. Бот сохранит ваш Telegram ID и проведёт по трём коротким шагам.
      </Alert>

      <Stack gap="sm">
        {STEPS.map((step, index) => {
          const Icon = step.icon
          return (
            <Paper key={step.title} withBorder radius="md" p="sm">
              <Group wrap="nowrap" gap="sm">
                <ThemeIcon color="indigo" variant="light" radius="xl" size={38}><Icon size={19} /></ThemeIcon>
                <div style={{ flex: 1 }}>
                  <Text size="sm" fw={700}>{index + 1}. {step.title}</Text>
                  <Text size="xs" c="dimmed">{step.text}</Text>
                </div>
                <IconCircleCheck size={18} color="#94a3b8" aria-hidden />
              </Group>
            </Paper>
          )
        })}
      </Stack>

      {botUsername ? (
        <Button
          component="a"
          href={`https://t.me/${botUsername}?start=${start}`}
          target="_blank"
          rel="noreferrer"
          color="indigo"
          size="md"
          leftSection={<IconBrandTelegram size={20} />}
          fullWidth
        >
          Начать регистрацию в Telegram
        </Button>
      ) : (
        <Alert color="yellow" variant="light">Бот временно не подключён. Попробуйте немного позже.</Alert>
      )}

      <Text size="xs" c="dimmed" ta="center">
        После регистрации Mini App войдёт автоматически, а на сайте можно будет использовать почту или телефон и пароль.
      </Text>

      <Group justify="center">
        <Text size="sm" c="var(--market-muted)">
          Уже есть аккаунт?{" "}
          {/* Поле под палец: замер дал ссылке 37 на 17 пикселей. Она стоит
              внутри предложения, поэтому растёт только по вертикали. */}
          <Anchor component={Link} href={`/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`} className="inline-touch-link" size="sm" c="indigo" fw={500}>
            Войти
          </Anchor>
        </Text>
      </Group>
    </Stack>
  )
}
