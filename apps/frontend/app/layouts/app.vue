<script setup lang="ts">
import { APP_SECTIONS, sectionPathMatches, type AppNavItem, type PaletteGroup } from '~/utils/app-nav';
import { useAuth } from '~/composables/useAuth';
import { useBranding } from '~/composables/useBranding';

/**
 * layouts/app.vue — оболочка приложения для авторизованного пользователя.
 *
 * Что даёт: слева рейл с разделами курса (сразу видно, из чего состоит
 * приложение), сверху шапка с поиском, темой и профилем, справа — виджет
 * активности за неделю. Любой раздел и действие доступны одной командой
 * (Cmd+K / Ctrl+K), поэтому до нужного места не нужно искать ссылку по экрану.
 *
 * Композиция взята из макета `/preview`, но собрана только из компонентов
 * Nuxt UI и семантических классов (`bg-default`, `bg-elevated`, `border-default`,
 * `text-muted`): макетные классы `mock.css` в продуктовые экраны не переносятся
 * (`DESIGN.md` §1–2). Цвета меняются в токенах, а не здесь.
 *
 * Разделов продукта пока нет (этап 2+), поэтому в рейле шесть пунктов, из них
 * активен «Сегодня», остальные выключены с пометкой «скоро» (`utils/app-nav.ts`).
 * Полностью реализованы только «Витрина» (`/design`) и — администратору —
 * «Админка» (`/admin`, у неё свой лейаут).
 */
const route = useRoute();
const { user, isAdmin, logout } = useAuth();
const { title: brandTitle, subtitle: brandSubtitle } = useBranding();
const { isDark, toggle } = useThemeMode();

/** Рейл на телефоне — выезжающая колонка, на `lg+` — закреплённая. */
const railOpen = ref(false);
/** Палитра команд (Cmd+K / Ctrl+K). */
const paletteOpen = ref(false);

/** Сервисные ссылки оболочки: витрина вида и админка (только администратору). */
const serviceLinks = computed<AppNavItem[]>(() => [
  { label: 'Витрина', icon: 'i-lucide-swatch-book', to: '/design' },
  ...(isAdmin.value ? [{ label: 'Админка', icon: 'i-lucide-layout-dashboard', to: '/admin' }] : []),
]);

/**
 * Личные разделы: «Прогресс» живёт в меню профиля, а не в рейле.
 *
 * Так решено в задаче `progress_and_error_drills`: прогресс смотрят по запросу
 * (D29: ничто не «кричит» о слабых местах само), поэтому вход — из шапки и из
 * виджета на «Сегодня», а не постоянным пунктом в списке разделов курса.
 */
const accountLinks: AppNavItem[] = [
  { label: 'Прогресс', icon: 'i-lucide-line-chart', to: '/progress' },
];

/** Заголовок в шапке — подпись текущего раздела (у вложенных путей — свой раздел). */
const pageTitle = computed(() => {
  const current = [...APP_SECTIONS, ...accountLinks, ...serviceLinks.value].find((item) =>
    sectionPathMatches(item.to, route.path),
  );
  return current?.label ?? 'Сегодня';
});

const brandTagline = computed(() => brandSubtitle.value || 'Личный репетитор');
const userInitial = computed(() => (user.value?.login?.trim().charAt(0) || '?').toUpperCase());

/**
 * Меню профиля в шапке: личные разделы (прогресс) и выход.
 *
 * Аватар раньше был просто кружком с буквой: теперь это кнопка с меню, поэтому
 * у неё есть видимая подпись для скринридера и кликабельная зона 36×36.
 * Ссылки ведут только туда, где что-то есть (пункты «скоро» сюда не попадают).
 */
const accountMenu = computed(() => [
  [
    ...accountLinks.map((link) => ({ label: link.label, icon: link.icon, to: link.to })),
    { label: 'Витрина', icon: 'i-lucide-swatch-book', to: '/design' },
    ...(isAdmin.value
      ? [{ label: 'Админка', icon: 'i-lucide-layout-dashboard', to: '/admin' }]
      : []),
  ],
  [{ label: 'Выйти', icon: 'i-lucide-log-out', onSelect: () => logout() }],
]);

/** Активный пункт: `/reading` подсвечен и внутри читалки `/reading/12`. */
const isActive = (to?: string) => sectionPathMatches(to, route.path);

/**
 * Палитра команд: переходы по существующим разделам и действия. Разделы «скоро»
 * сюда не попадают — команда не должна вести в пустоту. Порядок: сначала навигация,
 * затем действия.
 */
const paletteGroups = computed<PaletteGroup[]>(() => {
  const navigable = [...APP_SECTIONS, ...accountLinks, ...serviceLinks.value].filter(
    (item) => item.to,
  );

  return [
    {
      id: 'sections',
      label: 'Разделы',
      items: navigable.map((item) => ({
        label: item.label,
        icon: item.icon,
        to: item.to,
        // Закрываем палитру и когда маршрут не меняется (выбрали текущий раздел).
        onSelect: () => {
          paletteOpen.value = false;
        },
      })),
    },
    {
      id: 'actions',
      label: 'Действия',
      items: [
        {
          label: 'Сменить тему',
          icon: isDark.value ? 'i-lucide-sun' : 'i-lucide-moon',
          suffix: isDark.value ? 'тёмная' : 'светлая',
          onSelect: () => {
            paletteOpen.value = false;
            toggle();
          },
        },
        {
          label: 'Выйти',
          icon: 'i-lucide-log-out',
          onSelect: () => {
            paletteOpen.value = false;
            logout();
          },
        },
      ],
    },
  ];
});

/**
 * Горячая клавиша палитры. `meta_k` в Nuxt UI сам превращается в Ctrl+K на
 * не-Mac: своих слушателей `keydown` не пишем. `usingInput: true` — чтобы
 * сочетание срабатывало и из поля ввода.
 */
defineShortcuts({
  meta_k: {
    handler: () => {
      paletteOpen.value = !paletteOpen.value;
    },
    usingInput: true,
  },
  escape: () => {
    if (railOpen.value) railOpen.value = false;
  },
});

/* Мобильный рейл: закрывается по Esc, клику по фону и смене маршрута.
   Пока рейл открыт, страница под ним не прокручивается. */
let savedBodyOverflow = '';
watch(railOpen, (open) => {
  if (typeof document === 'undefined') return;
  if (open) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  } else {
    document.body.style.overflow = savedBodyOverflow;
  }
});

watch(() => route.path, () => {
  railOpen.value = false;
  paletteOpen.value = false;
});

onUnmounted(() => {
  if (typeof document !== 'undefined') document.body.style.overflow = savedBodyOverflow;
});
</script>

<template>
  <div class="flex min-h-dvh">
    <!-- Затемнение под мобильным рейлом -->
    <div
      v-if="railOpen"
      class="fixed inset-0 z-40 bg-inverted/20 backdrop-blur-sm lg:hidden"
      @click="railOpen = false"
    />

    <!-- Рейл: на `lg+` закреплён, ниже — выезжает по кнопке в шапке -->
    <aside
      class="fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-default bg-default transition-transform duration-200 lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0"
      :class="railOpen ? 'translate-x-0' : '-translate-x-full'"
    >
      <NuxtLink to="/" class="flex items-center gap-2.5 rounded-lg px-4 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
        <span class="flex size-9 items-center justify-center rounded-xl bg-primary text-inverted">
          <UIcon name="i-lucide-notebook-pen" class="size-5" />
        </span>
        <span class="min-w-0">
          <span class="block truncate text-sm font-semibold text-highlighted">{{ brandTitle }}</span>
          <span class="block truncate text-xs text-muted">{{ brandTagline }}</span>
        </span>
      </NuxtLink>

      <nav class="min-h-0 flex-1 overflow-y-auto px-2 py-2" aria-label="Разделы приложения">
        <p class="px-2.5 pb-1 text-xs font-medium uppercase tracking-wider text-muted">Разделы</p>

        <UButton
          v-for="section in APP_SECTIONS"
          :key="section.label"
          :to="section.to"
          :icon="section.icon"
          :disabled="section.soon"
          :title="section.soon ? 'Раздел появится на следующих этапах' : undefined"
          color="neutral"
          :variant="isActive(section.to) ? 'soft' : 'ghost'"
          :class="['justify-start', isActive(section.to) ? 'text-primary' : '']"
          block
        >
          {{ section.label }}

          <template v-if="section.soon" #trailing>
            <UBadge class="ml-auto" color="neutral" variant="subtle" size="sm">скоро</UBadge>
          </template>
        </UButton>

        <div class="my-2 h-px bg-border" />
        <p class="px-2.5 pb-1 text-xs font-medium uppercase tracking-wider text-muted">Сервис</p>

        <UButton
          v-for="link in serviceLinks"
          :key="link.to"
          :to="link.to"
          :icon="link.icon"
          color="neutral"
          :variant="isActive(link.to) ? 'soft' : 'ghost'"
          :class="['justify-start', isActive(link.to) ? 'text-primary' : '']"
          block
        >
          {{ link.label }}
        </UButton>
      </nav>

      <div class="shrink-0 border-t border-default px-3 py-3">
        <div class="mb-2 flex items-center gap-2.5">
          <span class="flex size-7 shrink-0 items-center justify-center rounded-full bg-elevated text-xs font-medium text-highlighted" aria-hidden="true">
            {{ userInitial }}
          </span>
          <span class="min-w-0">
            <span class="block truncate text-sm text-highlighted">{{ user?.login ?? 'Вы вошли' }}</span>
            <span class="block truncate text-xs text-muted">{{ isAdmin ? 'Администратор' : 'Ученик' }}</span>
          </span>
        </div>

        <UButton icon="i-lucide-log-out" color="neutral" variant="ghost" block @click="logout">
          Выйти
        </UButton>
      </div>
    </aside>

    <div class="flex min-w-0 flex-1 flex-col">
      <!-- Шапка: раздел, поиск, тема, профиль -->
      <header class="sticky top-0 z-30 shrink-0 border-b border-default bg-default/85 backdrop-blur-xl">
        <div class="flex items-center gap-2 px-3 py-2.5 sm:px-6">
          <UButton
            class="lg:hidden"
            icon="i-lucide-menu"
            color="neutral"
            variant="ghost"
            aria-label="Открыть меню"
            @click="railOpen = true"
          />

          <p class="min-w-0 truncate text-sm font-medium text-highlighted">{{ pageTitle }}</p>

          <div class="ml-auto flex items-center gap-1.5">
            <!-- Подпись — видимый текст кнопки, а не `aria-label`: ручная подпись
                 «Найти» расходилась с видимым текстом «Найти ⌘K» (axe
                 `label-content-name-mismatch`, WCAG 2.5.3). На узких экранах слово
                 остаётся в дереве доступности через `sr-only`, на sm+ — видимо. -->
            <UButton
              icon="i-lucide-search"
              color="neutral"
              variant="outline"
              aria-keyshortcuts="Meta+K"
              @click="paletteOpen = true"
            >
              <span class="sr-only sm:not-sr-only">Найти</span>

              <!-- Ярлык клавиши — украшение: в доступное имя он не входит (иначе
                   axe `label-content-name-mismatch`: видимый текст «Найти⌘K» не
                   совпадает с подписью «Найти»). Клавиша отдана `aria-keyshortcuts`. -->
              <template #trailing>
                <UKbd class="hidden sm:inline-flex" size="sm" value="meta" aria-hidden="true" />
                <span class="hidden text-xs text-muted sm:inline" aria-hidden="true">K</span>
              </template>
            </UButton>

            <!-- Один компонент темы на всё приложение (русская подпись, 36×36).
                 В палитре команд ниже — то же действие, то же состояние. -->
            <ThemeToggle />

            <!-- Меню профиля: «Прогресс» и выход. Отдельного пункта в рейле у
                 прогресса нет — он смотрится по запросу (D29). -->
            <UDropdownMenu
              :items="accountMenu"
              :content="{ align: 'end' }"
              :ui="{ item: 'min-h-9' }"
            >
              <UButton
                color="neutral"
                variant="ghost"
                size="lg"
                :aria-label="`Меню профиля: ${user?.login ?? 'вы вошли'}`"
              >
                <span
                  class="flex size-8 items-center justify-center rounded-full bg-elevated text-xs font-medium text-highlighted"
                  aria-hidden="true"
                >
                  {{ userInitial }}
                </span>
              </UButton>
            </UDropdownMenu>
          </div>
        </div>
      </header>

      <!-- Прокручивается содержимое; рейл и шапка остаются на месте -->
      <div class="flex min-w-0 flex-1 flex-col p-3.5 sm:p-4 lg:p-6">
        <div class="flex min-w-0 flex-1 flex-col gap-4 xl:flex-row">
          <main class="min-w-0 flex-1">
            <slot />
          </main>

          <aside class="shrink-0 xl:w-72">
            <WeekActivity />
          </aside>
        </div>
      </div>
    </div>

    <AppCommandPalette v-model:open="paletteOpen" :groups="paletteGroups" />
  </div>
</template>
