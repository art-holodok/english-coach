/**
 * pwa.client — регистрация service worker (только в проде).
 *
 * В dev service worker мешает горячей перезагрузке и кэширует старые модули,
 * поэтому регистрируем лишь в собранном приложении.
 *
 * Версия кэша — хеш сборки (D23): SW регистрируется как `/sw.js?v=<buildId>`,
 * а скрипт (`public/sw.js`) берёт версию из своего же адреса. Так каждый деплой
 * получает новый кэш оболочки, а старый удаляется в `activate`, без генерации
 * скрипта на сервере и без ручной правки константы.
 *
 * Тонкость: плагин исполняется уже после события `load` (гидрация Nuxt идёт
 * позже), поэтому «повесить обработчик на load» недостаточно — если страница
 * уже загружена, регистрируем сразу.
 */
export default defineNuxtPlugin(() => {
  if (import.meta.dev) return;
  if (!('serviceWorker' in navigator)) return;

  // `buildId` есть в `runtimeConfig.app` (Nuxt кладёт его при сборке); в dev он
  // равен 'dev', но до регистрации в dev дело не доходит.
  const buildId = String(useRuntimeConfig().app.buildId || '').replace(/[^a-zA-Z0-9._-]/g, '');
  const scriptUrl = buildId ? `/sw.js?v=${buildId}` : '/sw.js';

  const register = () => {
    navigator.serviceWorker.register(scriptUrl).catch((err) => {
      console.warn('[pwa] service worker не зарегистрирован:', err?.message ?? err);
    });
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
});
