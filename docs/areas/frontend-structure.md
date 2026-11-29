# Frontend Structure (Nuxt 3 SSR)

## Описание

Nuxt 4 (Vue 3 + Nitro-сервер, SSR, history-роутинг) + **Nuxt UI v4** (Tailwind 4). Публичная страница (`/`)
рендерится на сервере: счётчик пользователей и брендинг приходят в HTML с сервера
(через `useAsyncData` + `useHead`). Админка: `/admin` (CRUD пользователей) и
`/admin/files` (управление файлами в S3), `/design` — витрина компонентов.
Авторизация — JWT в httpOnly cookie (`auth_token`), обратно-совместимая с Bearer.

Frontend — отдельный сервис на порту **3000** (edge, за nginx-proxy). Backend
(Nest) — на **3001** (внутренний API); Nuxt проксирует `/api/**` → backend
через `routeRules`. Порты — дефолты; в dev переопределяются через `PORT` в
`.env.local` соответствующего сервиса (см. «Порты и env-файлы», без правок кода).

## Структура

```
apps/frontend/                  # Nuxt 4: код приложения в app/, server/ и public/ — в корне
├── nuxt.config.ts              # modules (@nuxt/ui), runtimeConfig, colorMode, icon, порт dev-сервера
├── tsconfig.json               # extends .nuxt/tsconfig.json
├── app/
│   ├── app.vue                 # Корень: брендинг (useHead) + NuxtLayout/NuxtPage
│   ├── app.config.ts           # Смысловой слой дизайн-системы: роли цветов + дефолты компонентов
│   ├── assets/css/main.css     # Токены (@theme static): шрифты, палитра, радиус, контрастные ступени
│   ├── pages/
│   │   ├── index.vue           # Публичная страница (SSR user count)
│   │   ├── login.vue           # Форма входа (middleware: guest)
│   │   ├── design.vue          # Витрина компонентов и состояний (эталон вида)
│   │   └── admin/
│   │       ├── index.vue       # Пользователи: UTable + форма (layout: admin)
│   │       └── files.vue       # Файлы S3: загрузка, фильтр, пагинация (layout: admin)
│   ├── layouts/
│   │   ├── default.vue         # Шапка публичных страниц (Nuxt UI: UButton, UColorModeButton)
│   │   └── admin.vue           # Сайдбар админки (sticky lg+, drawer на телефоне)
│   ├── composables/
│   │   ├── useApi.ts           # SSR-aware $fetch: client=/api (прокси), server=http://backend:3001/api
│   │   ├── useAuth.ts          # Cookie-auth (useCookie), login/logout/fetchUser
│   │   ├── useBranding.ts      # useAsyncData + useHead (title/favicon, SSR)
│   │   └── useThemeMode.ts     # Тема: cookie → isDark/toggle (совпадает на сервере и клиенте)
│   ├── utils/datetime.ts       # formatDate/formatDateTime с фиксированной таймзоной (SSR-safe)
│   ├── middleware/
│   │   ├── auth.ts             # Защита /admin: редирект /login без cookie
│   │   └── guest.ts            # /login: редирект /admin, если уже авторизован
│   └── plugins/
│       ├── color-mode-ssr.ts   # Класс light/dark на <html> уже в SSR (без мигания)
│       └── pwa.client.ts       # Регистрация /sw.js — только в проде
├── server/routes/
│   ├── api/[...path].ts        # Прокси /api/** → backend (адрес из runtimeConfig, а не из сборки)
│   └── manifest.webmanifest.ts # PWA-манифест: имя из брендинга, иконки, display: standalone
└── public/
    ├── favicon.svg             # Favicon (дефолт useBranding)
    ├── sw.js                   # Service worker: офлайн-обёртка, /api не кэшируется
    ├── offline.html            # Офлайн-заглушка (инлайн-CSS)
    └── icons/*.png             # Иконки PWA 192/512/maskable/apple-touch (scripts/gen-pwa-icons.mjs)
```

## PWA (установка на телефон + офлайн)

Даёт «установить приложение» на Android/iOS и показ страницы вместо ошибки
браузера при пропаже сети. Ключевые части:

| Файл | Роль |
|---|---|
| `server/routes/manifest.webmanifest.ts` | манифест генерируется на сервере из `GET /api/branding` (имя = `BRAND_TITLE`) + иконки + `display: standalone` |
| `public/sw.js` | service worker: навигация — network-first с фолбэком на `/offline.html`; статика (`/_nuxt/`, иконки) — stale-while-revalidate; `/api/**` **не кэшируется никогда** |
| `public/offline.html` | офлайн-заглушка, всё инлайном |
| `plugins/pwa.client.ts` | регистрация SW только в проде (`import.meta.dev` → выход); регистрирует сразу, если `document.readyState === 'complete'` |
| `scripts/gen-pwa-icons.mjs` | PNG-иконки без внешних зависимостей (SDF + суперсэмплинг, PNG через zlib) |

При изменении логики SW **обязательно поднимать `VERSION` в `sw.js`** — иначе у
клиентов навсегда останется старый офлайн-кэш. Caddy отдаёт `/sw.js` и
`/manifest.webmanifest` с `Cache-Control: no-cache`.

## Дизайн-система (Nuxt UI v4)

Три слоя; экраны не содержат «магических» цветов и отступов:

| Слой | Файл | Что задаёт |
|---|---|---|
| Токены | `app/assets/css/main.css` (`@theme static`) | шрифты Inter/JetBrains Mono (самохостинг через `@nuxt/fonts`), палитра `brand-50…950`, `--ui-radius`, контрастные ступени ролей |
| Роли и дефолты | `app/app.config.ts` | `primary = brand`, `neutral = slate`, дефолты кнопок, радиус карточек, `UAlert` без opacity |
| Экраны | `app/pages/**`, `app/layouts/**` | только композиция компонентов Nuxt UI |

Решения, которые легко сломать (полный список граблей — в `DESIGN.md`):

- **`@theme static` обязателен**: Tailwind 4 вырезает «неиспользуемые» переменные, а
  тёмная тема Nuxt UI ссылается на `--color-*-400` → иначе кнопки прозрачные.
- **Контраст ≥ 4.5:1**: в светлой теме роли смещены на тёмные ступени (`brand-600`,
  `green-800`, `amber-800`, `red-700`), проверяется axe.
- **Тема в cookie** + класс на `<html>` в SSR (`plugins/color-mode-ssr.ts`) — без мигания.
- **`useThemeMode()`** вместо `useColorMode()` в компонентах (на сервере значение не разрешено).
- **Даты — `utils/datetime.ts`** с фиксированной таймзоной (иначе mismatch сервер/клиент).
- **Таблицы админки в `<ClientOnly>`** со скелетоном (SSR-выгоды нет, mismatch был).
- **Иконки локально**: `icon: { localApiEndpoint: '/_icons', fallbackToApi: false }` +
  `@iconify-json/lucide`; путь `/api/_nuxt_icon` иначе перехватывался прокси.

```bash
npm run design:check:local   # 3 страницы × 390/768/1440 × light/dark + axe + скриншоты
npm run design:check:prod
```

Витрина `/design` — эталон вида: новый компонент сначала появляется там.

## Роуты (file-based, history)

| Path | Page | Layout | Auth |
|------|------|--------|------|
| `/` | `pages/index.vue` | `default` | No |
| `/login` | `pages/login.vue` | `default` | guest |
| `/admin` | `pages/admin/index.vue` | `admin` | Yes (`middleware/auth`) |
| `/admin/files` | `pages/admin/files.vue` | `admin` | Yes (`middleware/auth`) |

Хеш-роутинга нет: переходы — real history (`/admin`, `/login`).

## API-клиент (useApi)

Прокси `/api/**` → backend — файл `server/routes/api/[...path].ts`: адрес берётся из
`runtimeConfig.apiBase` в момент запроса (а не из `routeRules`, которые выполняются
на этапе сборки и «запекают» адрес в бандл).


`composables/useApi.ts` — обёртка над `$fetch`:
- **Клиент**: `baseURL = runtimeConfig.public.apiBase` (`/api`) — браузер → свой
  origin → Nitro проксирует `/api/**` → backend (routeRules).
- **Сервер (SSR)**: `baseURL = runtimeConfig.apiBase` (`http://backend:3001/api`)
  — прямой server-to-server fetch, мимо CORS.
- При SSR проксирует `useRequestHeaders(['cookie'])` на backend (чтобы защищённые
  эндпоинты работали под SSR).
- Пути передаются БЕЗ `/api` (baseURL его содержит): `request('/users/count')`.

## Auth Flow (cookie-based, httpOnly + visible-флаг)

Два cookie (ставит backend на `/api/auth/login`):
- `auth_token` — httpOnly JWT (защищён от XSS; браузер отправляет автоматически на /api).
- `auth_logged_in` — visible-флаг `1` (без секрета; для UI «залогинен?» без сетевого запроса).

1. Форма → `useAuth().login()` → `POST /api/auth/login` → backend ставит оба cookie
   (и возвращает `{ access_token }` для обратной совместимости).
2. `useCookie('auth_logged_in')` — readable на клиенте (флаг); `useCookie('auth_token')`
   читается только на сервере (httpOnly).
3. `middleware/auth.ts`: проверяет флаг (клиент) / токен (сервер) + `user` state;
   при отсутствии user валидирует через `fetchUser()` (cookie отправляется автоматически).
4. `logout()` → `POST /api/auth/logout` (clearCookie оба) + локальная очистка.
5. Bearer-auth обратно совместим — старые клиенты/e2e работают через заголовок.

## Брендинг (SSR-safe)

`useBranding` грузит `GET /api/branding` через `useAsyncData` и применяет
`useHead({ title, link: [{ rel: 'icon', href }] })` — `<title>` и favicon приходят
в HTML с сервера (не пустой дефолт до гидратации).

## Тема (без FOUC)

- Выбор хранится в cookie `nuxt-color-mode` (`colorMode.storage = 'cookie'`).
- `plugins/color-mode-ssr.ts` ставит `class="light|dark"` на `<html>` **в SSR-ответе**
  (значение берётся из cookie — на сервере `useColorMode()` ещё не разрешён).
- В компонентах используем `useThemeMode()`, а не `useColorMode()`: иначе сервер и
  клиент рендерят разную тему → «Hydration completed but contains mismatches».
- Переключатель — `UColorModeButton` (Nuxt UI). Своих плагинов/композаблов темы нет.

## Composables: SSR-правила (module-level → keyed-singleton)

Nuxt-композаблы (`useState`, `computed` на их основе, `useCookie`, `useHead` и др.)
требуют активного Nuxt-контекста (setup/plugin/middleware). Вызывать их **на уровне
модуля** (вне функции) нельзя — SSR падает с «A composable that requires
access to the Nuxt instance was called outside of a plugin, Nuxt hook, Nuxt
middleware, or Vue setup function».

Поэтому `useTheme.ts` и `useAuth.ts` используют **keyed-singleton-геттеры**,
вызываемые лениво внутри composable-функции (где контекст уже есть):

```ts
// ❌ module-level — SSR-краш
const isDark = computed(() => theme.value === 'dark');
export { isDark };

// ✅ keyed-singleton, вызывается внутри Nuxt-контекста
function themeState() { return useState<ThemePreference>('theme', () => 'system'); }
export function useIsDarkTheme() {
  const theme = themeState();
  return computed(() => theme.value === 'dark');
}
```

`plugins/theme.server.ts` вызывает `useIsDarkTheme()` **внутри тела плагина**
(`defineNuxtPlugin(() => { ... })`), а не импортирует module-level ref.

## Данные + loading (паттерн)

Раньше на админ-страницах данные копировались в `ref` через `watchEffect`, а спиннер
жил в отдельном `ref`. Это давало рассинхрон первого рендера: сервер уже показывал
строки, клиент начинал со «загрузки» → hydration mismatch.

Сейчас — один источник правды, без копирования:

```ts
const { data, status, refresh } = await useAsyncData('key', fetcher, {
  default: () => [] as Item[],
});

const items = computed(() => data.value ?? []);        // данные
const loading = computed(() => status.value === 'pending'); // флаг
await refresh();                                        // перезагрузка
```

Правило: состояние экрана вычисляется из `useAsyncData` (`data` / `status`),
а не дублируется в `ref` + `watch`.

## Runtime config

| Переменная | Контекст | Значение |
|---|---|---|
| `NUXT_PUBLIC_API_BASE` | client | `/api` (отн., через Nitro прокси) |
| `NUXT_API_BASE` | server (SSR) | `http://backend:3001/api` (dev: `http://localhost:3001/api`) |

Чтобы вынести frontend на отдельный сервер — сменить `NUXT_API_BASE` на публичный
URL backend (без правок кода).

## Порты и env-файлы (.env.local)

- `nuxt.config.ts` сам грузит `apps/frontend/.env.local` через dotenv (`override: true`) —
  Nuxt CLI (c12) подгружает только `.env`. Схема — та же, что у backend (`apps/backend/src/env.ts`).
- `devServer.port` берётся из `PORT` (fallback 3000) — **только для `nuxt dev`**;
  в проде порт задаёт `NITRO_PORT` (Docker/Nitro).
- Без правок кода настраиваются в `apps/frontend/.env` (под git) или `.env.local`
  (не под git, шаблон `apps/frontend/.env.local.example`): `PORT`,
  `NUXT_API_BASE`, `NUXT_PUBLIC_API_BASE`.
- При смене порта backend (`PORT` в `apps/backend/.env.local`) обновите
  `NUXT_API_BASE` у frontend (и `CORS_ORIGIN` у backend). После изменений
  перезапустите dev-сервер (`npm run kill:frontend` → `npm run dev:frontend:log`).

## Команды

| Команда | Описание |
|---|---|
| `npm run dev:frontend` | `nuxt dev` (порт из `PORT`, fallback 3000) |
| `npm run build:frontend` | `nuxt build` → `.output/` (Nitro server) |
| `npm run typecheck:frontend` | `nuxt typecheck` (vue-tsc --noEmit) |
| `npm run design:check:local` | вид + доступность: 3 страницы × 3 ширины × 2 темы, axe-core, скриншоты |
| `npm run design:check:prod` | то же на проде |
| `npm run ui:check:local` | быстрая проверка консоли/запросов без axe |

## Common issues

1. **SSR падает на `document is not defined`** — доступ к `document`/`window`/
   `localStorage` только в `import.meta.client` / `typeof window !== 'undefined'`.
2. **SSR-краш «composable called outside...»** — `useState`/`computed` на уровне
   модуля. См. «Composables: SSR-правила»: выноси в keyed-геттеры внутри функции.
3. **Бесконечный спиннер / данные не появляются** — не дублируй `data` в `ref`:
   см. «Данные + loading (паттерн)».
4. **FOUC темы** — тема должна храниться в cookie, а класс на `<html>` приходить
   в SSR (`plugins/color-mode-ssr.ts`); в компонентах — `useThemeMode()`.
5. **404 на `/favicon.svg` + Vue Router warn** — favicon должен лежать в
   `apps/frontend/public/favicon.svg` (Nuxt отдаёт `public/` автоматически).
6. **401 на /admin под SSR** — cookie не проксируется: проверь `useApi` (useRequestHeaders).
7. **CORS на клиенте** — `CORS_ORIGIN` backend должен включать origin Nuxt.
8. **SW не регистрируется в dev** — так и задумано (`import.meta.dev`); проверять
   установку нужно на собранном приложении (`npm run build` + `node .output/server/index.mjs`)
   или на проде.
9. **После правки `sw.js` у клиента старое поведение** — не поднят `VERSION`: кэш
   не удалится, старый SW продолжит работать до обновления версии.
10. **Прозрачные кнопки в тёмной теме** — палитра объявлена не через `@theme static`,
    Tailwind 4 вырезал оттенки, на которые ссылается тема.
11. **Иконки не рисуются** — не установлена коллекция (`@iconify-json/lucide`) или
    сработал `fallbackToApi` (внешний запрос); путь эндпоинта не должен попадать в `/api/**`.
12. **Значения на сервере и в браузере разошлись** — даты форматируй через
    `utils/datetime.ts`, таблицы с async-данными держи в `<ClientOnly>`.