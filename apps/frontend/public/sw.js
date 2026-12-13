/**
 * Service worker (офлайн-обёртка приложения).
 *
 * Зачем: без него браузер не считает сайт «устанавливаемым», и при пропаже
 * сети вместо приложения показывается страница ошибки браузера.
 *
 * Правила — намеренно консервативные:
 *   1. /api/** НЕ кэшируем никогда (данные пользователя и авторизация).
 *   2. Переходы по страницам (и `/cards`) — network-first: свежий SSR, при обрыве
 *      сети отдаём закэшированную страницу, а если её нет — `/offline.html`.
 *      `/cards` дополнительно кэшируется на install (см. `SHELL_PAGES`), поэтому
 *      офлайн-повторение открывается, даже если владелец зашёл не через него;
 *      данные карточек всё равно живут в IndexedDB (D23), а не в HTML.
 *   3. Статика (/_nuxt/, иконки, шрифты) — stale-while-revalidate:
 *      мгновенно из кэша + тихое обновление в фоне.
 *   4. Словарь читалки (/dict/**) — cache-first в отдельном кэше с версией
 *      словаря: после первого открытия читалки перевод слова работает офлайн,
 *      а обновление словаря — это новый DICT_VERSION, старый кэш удалится.
 *   5. Не-GET и чужие origin — пропускаем как есть.
 *
 * При изменении логики менять версию не нужно: она приходит из регистрации
 * (`/sw.js?v=<buildId>`, см. `plugins/pwa.client.ts`) и меняется на каждой
 * сборке. Старый кэш удалится в activate.
 */
const VERSION = cacheVersion();

/**
 * Версия кэша — хеш сборки из адреса скрипта.
 *
 * Почему так, а не константой в файле: `public/sw.js` — статика, в неё нельзя
 * подставить хеш при сборке. Браузер считает регистрацию с другим URL скрипта
 * новой (`sw.js?v=abc` ≠ `sw.js?v=def`), поэтому хеш в query — это и есть
 * «версия по хешу сборки» без генерации скрипта на сервере. Фолбэк — для старых
 * регистраций без параметра (они сами обновятся на новый файл).
 */
function cacheVersion() {
  try {
    const value = new URL(self.location.href).searchParams.get('v') || '';
    return value.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 40) || 'v3';
  } catch {
    return 'v3';
  }
}

const STATIC_CACHE = `en-coach-static-${VERSION}`;
const PAGES_CACHE = `en-coach-pages-${VERSION}`;
const OFFLINE_URL = '/offline.html';

/**
 * Экран повторения кэшируем на install: он должен открываться офлайн даже,
 * если владелец зашёл в приложение не через него (D23 — офлайн-снимок живёт в
 * IndexedDB, но HTML/скрипты страницы нужны из кэша).
 */
const SHELL_PAGES = ['/cards'];

/**
 * Положить страницу в кэш, но только если сервер отдал её саму, а не редирект
 * на `/login` (без cookie) — иначе офлайн `/cards` показал бы форму входа.
 */
async function precachePage(cache, url) {
  try {
    const response = await fetch(new Request(url, { cache: 'reload', credentials: 'same-origin' }));
    if (!response.ok || response.redirected) return;
    const type = response.headers.get('content-type') || '';
    if (!type.includes('text/html')) return;
    await cache.put(url, response);
  } catch {
    // Нет сети или не авторизован — просто не кэшируем эту страницу.
  }
}

// Версия словаря отдельно от версии SW: словарь качается скриптом
// (`npm run dict:fetch`) и меняется реже кода. Смена версии здесь = старый
// кэш словаря удаляется в activate, файлы скачаются заново.
const DICT_VERSION = 'en-ru-v1';
const DICT_CACHE = `en-coach-dict-${DICT_VERSION}`;

// Минимальный precache. /manifest.webmanifest требует живого backend,
// поэтому каждый ресурс кэшируем отдельно (сбой одного не ломает install).
// Сам словарь (~8 МБ) в precache не кладём: он нужен только читалке и
// скачивается при первом открытии книги (см. правило 4).
const PRECACHE = [OFFLINE_URL, '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const staticCache = await caches.open(STATIC_CACHE);
      await Promise.allSettled(
        PRECACHE.map((url) => staticCache.add(new Request(url, { cache: 'reload' }))),
      );

      const pagesCache = await caches.open(PAGES_CACHE);
      await Promise.allSettled(SHELL_PAGES.map((url) => precachePage(pagesCache, url)));
    })(),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = [STATIC_CACHE, PAGES_CACHE, DICT_CACHE];
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !keep.includes(k)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/_nuxt/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.svg' ||
    /\.(?:css|js|mjs|png|jpe?g|svg|webp|woff2?|ttf|ico)$/.test(url.pathname)
  );
}

function isDictionaryFile(url) {
  return url.pathname.startsWith('/dict/');
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // данные — только из сети

  // Навигация (сам переход на страницу)
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          // Редирект (например, `/cards` → `/login` без cookie) в кэш не кладём:
          // иначе офлайн вместо экрана показалась бы форма входа.
          if (response.ok && !response.redirected) {
            const cache = await caches.open(PAGES_CACHE);
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          const cached = await caches.match(request);
          return cached || caches.match(OFFLINE_URL);
        }
      })(),
    );
    return;
  }

  // Файлы словаря: сначала кэш (21 МБ распаковки не хочется тянуть повторно),
  // в фоне — тихое обновление. Именно это делает перевод офлайновым.
  if (isDictionaryFile(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(DICT_CACHE);
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response && response.ok) cache.put(request, response.clone());
            return response;
          })
          .catch(() => null);
        return cached || (await network) || Response.error();
      })(),
    );
    return;
  }

  // Статика: сначала кэш, параллельно обновляем.
  if (isStaticAsset(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response && response.ok) cache.put(request, response.clone());
            return response;
          })
          .catch(() => null);
        return cached || (await network) || Response.error();
      })(),
    );
  }
});
