<script setup lang="ts">
import { useAuth } from '~/composables/useAuth';
import { useBranding } from '~/composables/useBranding';

/**
 * layouts/admin.vue — каркас админ-панели (сайдбар + контент).
 *
 * Навигация и кнопки — компоненты Nuxt UI, поэтому размеры, фокус и ховеры
 * одинаковы во всём приложении. Адаптив: lg+ сайдбар закреплён, ниже —
 * drawer, который закрывается по Esc, клику по фону и смене маршрута.
 */
const { user, logout } = useAuth();
const { title } = useBranding();
const route = useRoute();

const sidebarOpen = ref(false);

const navItems = [
  { label: 'Пользователи', to: '/admin', icon: 'i-lucide-users' },
  { label: 'Файлы', to: '/admin/files', icon: 'i-lucide-folder-open' },
];

const isActive = (path: string) => route.path === path;

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && sidebarOpen.value) sidebarOpen.value = false;
}

let savedBodyOverflow = '';
watch(sidebarOpen, (open) => {
  if (typeof document === 'undefined') return;
  if (open) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  } else {
    document.body.style.overflow = savedBodyOverflow;
  }
});

watch(() => route.path, () => { sidebarOpen.value = false; });

let lgMedia: MediaQueryList | null = null;
const onLgChange = (e: MediaQueryListEvent) => { if (e.matches) sidebarOpen.value = false; };

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  lgMedia = window.matchMedia('(min-width: 1024px)');
  lgMedia.addEventListener('change', onLgChange);
});

onUnmounted(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown);
  lgMedia?.removeEventListener('change', onLgChange);
  if (typeof document !== 'undefined') document.body.style.overflow = savedBodyOverflow;
});
</script>

<template>
  <!--
    Холст лейаута намеренно **без** своей заливки: канвас рисует `body`
    (`main.css`), а поверх него — слой фона из профиля вида
    (`ThemeBackdrop` в `app.vue`). С `bg-default` слой фона карточки-фото и
    узор не были бы видны совсем: непрозрачный корень перекрывал бы их.
  -->
  <div class="flex min-h-dvh">
    <!-- Затемнение под мобильным drawer -->
    <div
      v-if="sidebarOpen"
      class="fixed inset-0 z-40 bg-black/40 lg:hidden"
      @click="sidebarOpen = false"
    />

    <!--
      Рейл админки — тоже поверхность: заливка с плотностью из профиля вида
      (`surface-fill`), но без радиуса панели — рейл прижат к краю окна.
      Его геометрию (ширину и границу справа) диктует сам рейл.
    -->
    <aside
      class="surface-fill fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-default transition-transform duration-200 lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0"
      :class="sidebarOpen ? 'translate-x-0' : '-translate-x-full'"
    >
      <div class="flex items-center gap-2.5 px-4 py-4">
        <span class="flex size-9 items-center justify-center rounded-xl bg-primary text-white">
          <UIcon name="i-lucide-notebook-pen" class="size-5" />
        </span>
        <span class="min-w-0">
          <span class="block truncate text-sm font-semibold text-highlighted">{{ title }}</span>
          <span class="block text-xs text-muted">Админ-панель</span>
        </span>
      </div>

      <nav class="min-h-0 flex-1 overflow-y-auto px-2 py-2" aria-label="Навигация админ-панели">
        <UButton
          to="/"
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
          block
          class="justify-start"
        >
          Вернуться в приложение
        </UButton>

        <div class="my-2 h-px bg-border" />

        <UButton
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          :icon="item.icon"
          color="neutral"
          :variant="isActive(item.to) ? 'soft' : 'ghost'"
          :class="['justify-start', isActive(item.to) ? 'text-primary' : '']"
          block
        >
          {{ item.label }}
        </UButton>
      </nav>

      <div class="shrink-0 border-t border-default px-3 py-3">
        <div class="flex items-center gap-1">
          <span class="min-w-0 flex-1 truncate text-xs text-muted">{{ user?.login }}</span>
          <UButton
            icon="i-lucide-log-out"
            color="error"
            variant="ghost"
            size="lg"
            class="shrink-0"
            aria-label="Выйти"
            title="Выйти"
            @click="logout"
          />
          <span class="flex shrink-0 items-center">
            <ThemeToggle />
          </span>
        </div>
      </div>
    </aside>

    <div class="flex min-w-0 flex-1 flex-col">
      <header
        class="sticky top-0 z-30 shrink-0 border-b border-default bg-default/85 backdrop-blur-xl lg:hidden"
      >
        <div class="flex items-center gap-2 px-3 py-2.5 sm:px-6">
          <UButton
            icon="i-lucide-menu"
            color="neutral"
            variant="ghost"
            aria-label="Открыть меню"
            @click="sidebarOpen = true"
          />
          <h1 class="truncate text-base font-semibold text-highlighted">Админ-панель</h1>
        </div>
      </header>

      <main class="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <slot />
      </main>
    </div>
  </div>
</template>
