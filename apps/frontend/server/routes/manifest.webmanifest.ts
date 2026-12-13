/**
 * /manifest.webmanifest — «паспорт» приложения для установки на телефон.
 *
 * Зачем серверный роут, а не статический файл в public/: название бренда
 * живёт в env backend (BRAND_TITLE) и отдаётся через GET /api/branding.
 * Здесь мы читаем тот же источник, поэтому имя на иконке в лаунчере совпадает
 * с заголовком сайта и не дублируется константой.
 *
 * Отдаётся как application/manifest+json. Кэша нет намеренно: вместе с
 * `/sw.js` манифест должен обновиться сразу после деплоя (те же правила, что
 * в `docker/caddy/Caddyfile`), иначе телефон держит старый «паспорт» с прежним
 * названием; файл маленький — перезапрашивать его не жалко.
 */
export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event);

  let title = process.env.BRAND_TITLE?.trim() || 'English Coach';
  let subtitle = process.env.BRAND_SUBTITLE?.trim() || '';

  try {
    const branding = await $fetch<{ title?: string; subtitle?: string }>('/branding', {
      baseURL: config.apiBase as string,
      timeout: 3000,
    });
    title = branding?.title?.trim() || title;
    subtitle = branding?.subtitle?.trim() || subtitle;
  } catch {
    // backend недоступен — не роняем манифест, берём дефолты выше
  }

  setHeader(event, 'Content-Type', 'application/manifest+json; charset=utf-8');
  setHeader(event, 'Cache-Control', 'no-cache');

  return {
    name: title,
    // В лаунчере Android подпись обрезается до ~12 символов; режем по границе
    // слова, чтобы не получалось «English Coac».
    short_name: title.length <= 12 ? title : (title.split(' ')[0] ?? title).slice(0, 12),
    description: subtitle || 'Персональный репетитор английского',
    lang: 'ru',
    dir: 'ltr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#4f46e5',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
});
