<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useAuth } from '~/composables/useAuth';
import { useBranding } from '~/composables/useBranding';

/**
 * Главная (/). Два вида одной страницы:
 *
 * - гость видит публичную карточку со статистикой и кнопкой входа (лейаут
 *   `default`) — прежний вид, он не изменился;
 * - вошедшему тот же маршрут открывается в оболочке приложения
 *   (`middleware/shell` → `layouts/app.vue`) и показывает «Сегодня» по макету
 *   `/preview` (`components/today/Dashboard.vue`): приветствие, показатели,
 *   план, последние занятия, слово дня, слабые места и активность за неделю.
 *
 * Почему два вида в одном файле, а не два маршрута: маршрут один (`/`), и именно
 * он должен оставаться «домашним» до и после входа. Публичная часть тянет только
 * публичный `/users/count`; рабочие данные запрашивает дашборд, который гостю не
 * рендерится вовсе — поэтому гость не получает 401 в консоли.
 *
 * Заголовок вкладки — «Сегодня · <бренд>»: бренд настраивается (`BRAND_TITLE`) и
 * приходит из `useBranding()`, хардкодить его нельзя (как на остальных экранах).
 */
definePageMeta({ middleware: ['shell'] });

const { title: brandTitle, subtitle } = useBranding();
const { isAuthenticated } = useAuth();
const api = useApi();

useHead({ title: computed(() => `Сегодня · ${brandTitle.value}`) });

interface UserCountResponse {
  total: number;
  adminCount: number;
}

/** Публичная статистика: её видит гость (вход в приложение). */
const { data: userCount, status } = await useAsyncData<UserCountResponse>(
  'user-count',
  () => api.request<UserCountResponse>('/users/count'),
  { default: () => ({ total: 0, adminCount: 0 }) },
);

const publicStats = computed(() => [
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
  <!-- Вошедшему — «Сегодня» по макету. Своей минимальной высоты у страницы нет:
       оболочка забирает свободное место, страница прокручивается целиком. -->
  <TodayDashboard v-if="isAuthenticated" />

  <!-- Гость — прежняя публичная карточка (лейаут `default`, шапка сайта). -->
  <div v-else class="mx-auto w-full max-w-xl py-6 sm:py-10">
    <UCard :ui="{ body: 'p-8 sm:p-10' }">
      <div class="text-center">
        <div class="mx-auto mb-5 flex size-14 items-center justify-center rounded-2xl bg-primary text-inverted shadow-sm">
          <UIcon name="i-lucide-notebook-pen" class="size-7" />
        </div>

        <h1 class="text-2xl font-semibold tracking-tight text-highlighted">{{ brandTitle }}</h1>
        <p v-if="subtitle" class="mt-1 text-sm text-muted">{{ subtitle }}</p>
        <p class="mt-3 text-sm text-muted">
          Это публичная страница. Здесь отображается общая статистика системы.
        </p>
      </div>

      <div class="mt-8 grid gap-4 sm:grid-cols-2">
        <template v-if="status === 'pending'">
          <USkeleton v-for="i in 2" :key="i" class="h-24 rounded-xl" />
        </template>
        <template v-else>
          <div
            v-for="stat in publicStats"
            :key="stat.label"
            class="rounded-xl border border-default bg-elevated p-5 text-center"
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

      <div class="mt-8 flex justify-center">
        <UButton to="/login" size="lg" icon="i-lucide-log-in">Войти в админ-панель</UButton>
      </div>
    </UCard>
  </div>
</template>
