/**
 * useThemeMode — тема приложения в одном месте.
 *
 * Зачем не `useColorMode()` напрямую: на сервере Nuxt UI успевает прочитать
 * cookie, но `colorMode.value` при этом остаётся дефолтным ('light'). Любой
 * компонент, который рендерит текущую тему, получает разное значение на сервере
 * и в браузере → «Hydration completed but contains mismatches».
 *
 * Здесь оба источника сводятся в один: сначала cookie (её видит и сервер,
 * и клиент), затем значение composable.
 */
export function useThemeMode() {
  const colorMode = useColorMode();
  const cookie = useCookie<string | null>('nuxt-color-mode');

  const isDark = computed(() => {
    const stored = cookie.value;
    if (stored === 'dark' || stored === 'light') return stored === 'dark';
    return colorMode.value === 'dark';
  });

  /**
   * Переключение темы. Опорное состояние берём с самого документа: `colorMode.value`
   * при предпочтении `system` может не совпадать с тем, что уже применено к `<html>`,
   * и первый клик уходил в «ничего не изменилось» (cookie писалась `light` при светлой
   * странице). Документ — единственный источник правды о том, что видит человек.
   */
  function toggle() {
    const currentlyDark = import.meta.client
      ? document.documentElement.classList.contains('dark')
      : isDark.value;
    colorMode.preference = currentlyDark ? 'light' : 'dark';
  }

  return { isDark, toggle };
}
