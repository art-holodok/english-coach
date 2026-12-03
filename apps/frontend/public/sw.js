/**
 * Service worker (офлайн-обёртка приложения).
 *
 * Зачем: без него браузер не считает сайт «устанавливаемым», и при пропаже
 * сети вместо приложения показывается страница ошибки браузера.
 *
 * Правила — намеренно консервативные:
 *   1. /api/** НЕ кэшируем никогда (данные пользователя и авторизация).
 *   2. Переходы по страницам — network-first: свежий SSR, при обрыве сети
 *      отдаём закэшированный /offline.html.
 *   3. Статика (/_nuxt/, иконки, шрифты) — stale-while-revalidate:
 *      мгновенно из кэша + тихое обновление в фоне.
 *   4. Словарь читалки (/dict/**) — cache-first в отдельном кэше с версией
 *      словаря: после первого открытия читалки перевод слова работает офлайн,
 *      а обновление словаря — это новый DICT_VERSION, старый кэш удалится.
 *   5. Не-GET и чужие origin — пропускаем как есть.
 *
 * При изменении логики обязательно менять VERSION: старый кэш удалится в activate.
 */
const VERSION = 'v2';
const STATIC_CACHE = `en-coach-static-${VERSION}`;
const PAGES_CACHE = `en-coach-pages-${VERSION}`;
const OFFLINE_URL = '/offline.html';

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
    caches.open(STATIC_CACHE).then((cache) =>
      Promise.allSettled(PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' })))),
    ),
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
          const cache = await caches.open(PAGES_CACHE);
          cache.put(request, response.clone());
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
