<script setup lang="ts">
/**
 * «Сегодня» → «Последние занятия»: до пяти строк со свежими разговорами.
 *
 * Данные — `GET /api/sessions?limit=5` (тот же ответ, что на `/chat`, плюс
 * `weekCount` для полосы показателей). Строка — ссылка на занятие целиком:
 * тап по заголовку продолжает разговор, отдельная кнопка-стрелка внутри ссылки
 * была бы вложенным интерактивом.
 *
 * Дата — «Вчера»/«3 дня назад» от **серверной** даты (`today` в payload), старше
 * недели — `formatDate`. Считать от `new Date()` в браузере нельзя: сервер и
 * клиент дали бы разный текст и hydration mismatch (`DESIGN.md` §8).
 *
 * Пусто — приглашение с действием: «Начните первое занятие» и кнопка в `/chat`.
 * Блок не исчезает: без него панель «План» осталась бы одна.
 */
import { messagesCountLabel, type ChatSessionSummary } from '~/utils/chat';
import { relativeDayLabel } from '~/utils/datetime';

const props = defineProps<{
  sessions: ChatSessionSummary[];
  /** Календарная дата сервера (`YYYY-MM-DD`) — от неё считаются «вчера/3 дня назад». */
  today: string;
  /** Первая загрузка списка. */
  loading?: boolean;
}>();

/** Подпись даты занятия: «Вчера», «3 дня назад», дальше — дата. */
const dayLabel = (session: ChatSessionSummary) => relativeDayLabel(session.occurredAt, props.today);
</script>

<template>
  <div class="flex flex-1 flex-col px-4 py-3 sm:px-5">
    <h2 class="text-sm font-medium text-highlighted">Последние занятия</h2>

    <div v-if="loading" class="mt-2 space-y-2" aria-hidden="true">
      <USkeleton v-for="i in 3" :key="i" class="h-11 rounded-lg" />
    </div>

    <!-- Пусто: приглашение и то же действие, что главная кнопка занятий. -->
    <div
      v-else-if="sessions.length === 0"
      class="mt-2 rounded-lg border border-dashed border-default px-3 py-4"
    >
      <p class="text-sm text-muted">Занятий пока нет. Начните первое занятие — оно продолжит прошлое.</p>
      <UButton class="mt-2 max-lg:min-h-9" to="/chat" icon="i-lucide-plus" size="sm">
        Начать занятие
      </UButton>
    </div>

    <ul v-else class="mt-2">
      <li v-for="session in sessions" :key="session.id">
        <NuxtLink
          :to="`/chat/${session.id}`"
          class="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-elevated/60 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
        >
          <span
            class="flex size-7 shrink-0 items-center justify-center rounded-lg bg-default text-muted"
            aria-hidden="true"
          >
            <UIcon name="i-lucide-message-circle" class="size-3.5" />
          </span>

          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm text-highlighted">{{ session.title }}</span>
            <span class="block truncate text-xs text-muted">
              {{ dayLabel(session) }} · {{ messagesCountLabel(session.messageCount) }}
            </span>
          </span>

          <UIcon name="i-lucide-chevron-right" class="size-4 shrink-0 text-muted" aria-hidden="true" />
        </NuxtLink>
      </li>
    </ul>

    <UButton
      class="mt-1 self-start max-lg:min-h-9"
      to="/chat"
      color="neutral"
      variant="ghost"
      size="sm"
      trailing-icon="i-lucide-arrow-right"
    >
      Все занятия
    </UButton>
  </div>
</template>
