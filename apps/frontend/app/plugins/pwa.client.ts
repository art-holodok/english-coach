/**
 * pwa.client — регистрация service worker (только в проде).
 *
 * В dev service worker мешает горячей перезагрузке и кэширует старые модули,
 * поэтому регистрируем лишь в собранном приложении.
 *
 * Тонкость: плагин исполняется уже после события `load` (гидрация Nuxt идёт
 * позже), поэтому «повесить обработчик на load» недостаточно — если страница
 * уже загружена, регистрируем сразу.
 */
export default defineNuxtPlugin(() => {
  if (import.meta.dev) return;
  if (!('serviceWorker' in navigator)) return;

  const register = () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('[pwa] service worker не зарегистрирован:', err?.message ?? err);
    });
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
});
