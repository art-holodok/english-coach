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

  function toggle() {
    colorMode.preference = isDark.value ? 'light' : 'dark';
  }

  return { isDark, toggle };
}
