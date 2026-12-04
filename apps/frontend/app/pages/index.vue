<script setup lang="ts">
import { useAuth } from '~/composables/useAuth';
import { useBranding } from '~/composables/useBranding';

/**
 * Главная (/). Два вида одной страницы:
 *
 * - гость видит публичную карточку со статистикой и кнопкой входа
 *   (лейаут `default`);
 * - после входа тот же маршрут открывается внутри оболочки приложения
 *   (`middleware/shell` → `layouts/app.vue`), а разделы курса — в рейле.
 *
 * Собрана из компонентов Nuxt UI: токены и поведение (размеры, состояния,
 * контраст) приходят из дизайн-системы, локальных «магических» классов нет.
 * Данные — SSR: счётчик пользователей приходит в HTML с сервера.
 *
 * Вошедшему сверху показывается «Сегодня»: карточка отработки дня (если есть
 * тема в фокусе и её ещё не отрабатывали, D29) и вход в «Прогресс». В рейл
 * прогресс не добавлен намеренно — его смотрят по запросу, а не каждый заход.
 *
 * Виджет «Активность за неделю» (задача `week_activity_home_only`) — только здесь:
 * в оболочке правой колонки нет, в рабочих разделах он мешал вертикали. На `xl+`
 * стоит справа, на узких — под карточкой. Точную сетку главной задаёт
 * `today_home_mock` — здесь только простая обёртка, чтобы виджет был на месте.
 */
definePageMeta({ middleware: ['shell'] });

const { title, subtitle } = useBranding();
const { isAuthenticated } = useAuth();

interface UserCountResponse {
  total: number;
  adminCount: number;
}

const { data: userCount, status } = await useAsyncData<UserCountResponse>(
  'user-count',
  () => useApi().request<UserCountResponse>('/users/count'),
  { default: () => ({ total: 0, adminCount: 0 }) },
);

const stats = computed(() => [
  {
    label: 'Всего пользователей',
    value: userCount.value?.total ?? 0,
    icon: 'i-lucide-users',
  },
  {
    label: 'Администраторов',
    value: userCount.value?.adminCount ?? 0,
    icon: 'i-lucide-shield-check',
  },
]);
</script>

<template>
  <div
    class="flex min-h-[calc(100dvh-5rem)] flex-col items-center justify-center gap-4 px-4 py-10 xl:flex-row xl:items-start"
  >
    <div class="w-full max-w-xl space-y-4">
      <ProgressTodayDrillCard v-if="isAuthenticated" />

      <UCard :ui="{ body: 'p-8 sm:p-10' }">
        <div class="text-center">
          <div class="mx-auto mb-5 flex size-14 items-center justify-center rounded-2xl bg-primary text-white shadow-sm">
            <UIcon name="i-lucide-notebook-pen" class="size-7" />
          </div>

          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">{{ title }}</h1>
          <p v-if="subtitle" class="mt-1 text-sm text-muted">{{ subtitle }}</p>
          <p class="mt-3 text-sm text-muted">
            <template v-if="isAuthenticated">
              Ваше рабочее место. Разделы курса появятся на следующих этапах — пока открыты
              витрина вида и админка.
            </template>
            <template v-else>
              Это публичная страница. Здесь отображается общая статистика системы.
            </template>
          </p>
        </div>

        <div class="mt-8 grid gap-4 sm:grid-cols-2">
          <template v-if="status === 'pending'">
            <USkeleton v-for="i in 2" :key="i" class="h-24 rounded-xl" />
          </template>
          <template v-else>
            <div
              v-for="stat in stats"
              :key="stat.label"
              class="rounded-xl border border-default bg-elevated/60 p-5 text-center"
            >
              <UIcon :name="stat.icon" class="mx-auto size-5 text-muted" />
              <p class="mt-2 text-sm text-muted">{{ stat.label }}</p>
              <p class="mt-1 text-3xl font-semibold text-highlighted">{{ stat.value }}</p>
            </div>
          </template>
        </div>

        <UAlert
          v-if="status === 'error'"
          class="mt-6"
          color="error"
          variant="soft"
          icon="i-lucide-triangle-alert"
          title="Не удалось загрузить статистику"
          description="Обновите страницу чуть позже."
        />

        <div v-if="!isAuthenticated" class="mt-8 flex justify-center">
          <UButton to="/login" size="lg" icon="i-lucide-log-in">Войти в админ-панель</UButton>
        </div>

        <div v-else class="mt-8 flex flex-wrap justify-center gap-2">
          <UButton to="/progress" size="lg" icon="i-lucide-line-chart">
            Прогресс и отработки
          </UButton>
          <UButton to="/chat" color="neutral" variant="outline" size="lg" icon="i-lucide-message-circle">
            К занятиям
          </UButton>
        </div>
      </UCard>
    </div>

    <!-- Виджет недели — только на главной и только вошедшему: гость видит
         публичную карточку без рабочей метрики. -->
    <div v-if="isAuthenticated" class="w-full max-w-xl xl:w-72 xl:max-w-none">
      <WeekActivity />
    </div>
  </div>
</template>
