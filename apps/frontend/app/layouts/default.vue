<script setup lang="ts">
import { useAuth } from '~/composables/useAuth';
import { useBranding } from '~/composables/useBranding';

/**
 * layouts/default.vue — каркас публичных страниц.
 * Шапка собрана из Nuxt UI (UButton, UIcon): одинаковые размеры и состояния
 * кнопок на всех экранах, ничего не задаём вручную. Тему переключает общий
 * `ThemeToggle` — у него русская подпись и зона клика ≥ 36×36.
 */
const { isAuthenticated, logout } = useAuth();
const { title, subtitle } = useBranding();

const navItems = computed(() => [
  ...(isAuthenticated.value
    ? [
        { label: 'Админ-панель', to: '/admin', icon: 'i-lucide-layout-dashboard' },
        { label: 'Компоненты', to: '/design', icon: 'i-lucide-swatch-book' },
      ]
    : [{ label: 'Компоненты', to: '/design', icon: 'i-lucide-swatch-book' }]),
]);
</script>

<template>
  <!--
    Корень без своей заливки: холст рисует `body` (`main.css`), а поверх него —
    слой фона из профиля вида (`ThemeBackdrop` в `app.vue`). Иначе непрозрачный
    `bg-default` перекрыл бы и фото, и узор фона на публичных страницах.
    В чистых темах вид тот же: светлая — `#fff` (как `bg-default`), тёмная —
    холст `body` (тот же, что у оболочки).
  -->
  <div class="min-h-dvh">
    <header
      class="sticky top-0 z-40 border-b border-default bg-default/80 backdrop-blur-xl"
    >
      <div class="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <NuxtLink to="/" class="flex items-center gap-3">
          <span class="flex size-10 items-center justify-center rounded-xl bg-primary text-white">
            <UIcon name="i-lucide-notebook-pen" class="size-5" />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-base font-semibold text-highlighted">{{ title }}</span>
            <span v-if="subtitle" class="block truncate text-xs text-muted">{{ subtitle }}</span>
          </span>
        </NuxtLink>

        <div class="flex items-center gap-2">
          <UButton
            v-for="item in navItems"
            :key="item.to"
            :to="item.to"
            :icon="item.icon"
            color="neutral"
            variant="ghost"
            size="lg"
            class="hidden sm:inline-flex"
          >
            {{ item.label }}
          </UButton>

          <ThemeToggle />

          <UButton
            v-if="isAuthenticated"
            icon="i-lucide-log-out"
            color="neutral"
            variant="outline"
            @click="logout"
          >
            Выйти
          </UButton>
        </div>
      </div>
    </header>

    <main class="mx-auto flex max-w-6xl flex-col">
      <slot />
    </main>
  </div>
</template>
