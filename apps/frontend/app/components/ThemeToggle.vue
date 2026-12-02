<script setup lang="ts">
/**
 * ThemeToggle — единственная кнопка переключения темы в приложении.
 *
 * Зачем отдельный компонент: раньше тема переключалась в трёх местах по-разному
 * (`UColorModeButton` в `default`/`admin` и своя кнопка в `app`). У встроенной
 * английская подпись («Switch to dark mode») на русской странице, у всех трёх —
 * зона клика 32×32 при пороге `DESIGN.md` §5 (≥ 36×36 на телефоне). Здесь один
 * вид и одна подпись: `size="lg"` у иконочной кнопки Nuxt UI — ровно 36×36.
 *
 * Логики темы здесь нет: всё в `useThemeMode()` (cookie `nuxt-color-mode`,
 * поэтому сервер и клиент рендерят одно и то же — без hydration-mismatch).
 */
const { isDark, toggle } = useThemeMode();

/** Подпись описывает действие, а не текущее состояние (как у чекбокса). */
const label = computed(() => (isDark.value ? 'Включить светлую тему' : 'Включить тёмную тему'));
</script>

<template>
  <UButton
    color="neutral"
    variant="ghost"
    size="lg"
    :icon="isDark ? 'i-lucide-sun' : 'i-lucide-moon'"
    :aria-label="label"
    :title="label"
    @click="toggle()"
  />
</template>
