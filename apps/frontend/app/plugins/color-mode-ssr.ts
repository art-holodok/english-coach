/**
 * Тема на сервере: проставляем класс на <html> ещё в SSR.
 *
 * Зачем: @nuxtjs/color-mode читает выбор из cookie (storage: 'cookie'), но класс
 * на <html> вешает только клиентский скрипт. Тогда сервер отдаёт разметку без темы,
 * клиент добавляет класс → предупреждение «Hydration completed but contains
 * mismatches» и мигание светлой темы у тех, кто выбрал тёмную.
 *
 * Здесь мы берём уже известное на сервере значение (preference из cookie) и
 * отдаём его в htmlAttrs — обе стороны рендерят одно и то же.
 */
export default defineNuxtPlugin(() => {
  const colorMode = useColorMode();
  // На сервере значение из composable может быть ещё не разрешено (preference
  // = 'system'), поэтому подстраховываемся чтением cookie напрямую.
  const cookie = useCookie<string | null>('nuxt-color-mode');

  const theme = computed<'light' | 'dark'>(() => {
    // На сервере composable ещё не разрешён (preference='system' → 'light'),
    // поэтому приоритет у cookie; на клиенте оба источника совпадают.
    const stored = cookie.value;
    if (stored === 'dark' || stored === 'light') return stored;
    const value = colorMode.value;
    return value === 'dark' ? 'dark' : 'light';
  });

  useHead({
    htmlAttrs: { class: computed(() => theme.value) },
  });
});
