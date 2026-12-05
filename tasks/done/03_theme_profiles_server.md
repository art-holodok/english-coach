# 03 · Кастомизация темы в финале: профили на сервере (≤ 3) + панель настроек + фото фона

Владелец (2026-12-05): «Функционал по кастомизации тем должен тоже быть в конечной версии.
Кастомизация может переезжать между устройствами, но тогда пусть сохраняется в отдельном профиле
и выбирается отдельно на каждом устройстве. Сделай пока ограничение в 3 профиля. Загрузку своей
картинки оставляем.»

Часть 3 из 3. Предыдущие: `01_mockup_shell_layout` (оболочка 1:1),
`02_mockup_surfaces_tokens` (токены заливки/фонов/узоров/акцентов/шрифтов).

---

## Контекст (анализ кода)

**Что уже будет к старту задачи (после 01 и 02):**

- оболочка по макету: рейл 240 + шапка-строка (название раздела, дата, поиск `⌘K`, тема, аватар),
  `h-[100svh]` со скроллом в `<main>`, мобильный drawer;
- токены/классы макета в `main.css`: `--surface-fill`, `--surface-fill-alpha`, `--surface-row-alpha`,
  `--page-bg-tint`, `--pattern-opacity`, `--wash-a/b`, `--accent-ink`, `--accent-solid`,
  классы `fill-*`, `wash-*`, `pattern-*`, `accent-*`, `font-*`, `.page-bg-tint`, `.surface-glass`;
- кнопки настроек в шапке ещё нет — её добавляет эта задача (место зарезервировано справа от поиска).

**Эталон поведения — `apps/frontend/app/pages/preview.vue`:** панель настроек в `UPopover`
(`max-h-[70vh] w-72 space-y-4 overflow-y-auto p-3.5`), `Tune`-модель с **раздельными значениями для
светлой и тёмной темы** (заливка, её плотность, цвет фона, цвет узора), `DEFAULT_TUNE` («чистые темы»),
`normalizeTune` + `LEGACY_*` (устойчивость к старым значениям), cookie `preview-tune`.
Сейчас это cookie страницы примерки; продуктовые страницы её не читают.

**Бэкенд — что переиспользуем:**

- `apps/backend/src/settings/` — образец: `settings.controller.ts` (`@Controller('settings')`,
  `JwtAuthGuard`, `GET`/`PATCH`), `settings.service.ts` (валидация значений: «битое → дефолт»),
  `entities/setting.entity.ts` (таблица `settings`, `key` + `value_json`, уникальный ключ).
- `apps/backend/src/files/` — загрузка картинки уже есть: `POST /api/files` (multipart, случайное имя
  через `FileService.uploadFileWithRandomName`), `POST /api/files/presigned-upload`,
  `GET /api/files/stream|download`, `DELETE /api/files`, `entities/file.entity.ts`, лимиты в
  `files.controller.ts` (проверить текущий `limits.fileSize` и поднять/передать 2 МБ осознанно).
- Миграции — `apps/backend/src/migrations/` (`AddDrillAttempts`, `AddErrorTracking` и т.д.),
  TypeORM + SQLite/Postgres, `DB_SYNCHRONIZE` для dev. Стиль миграции: один файл, `up/down`,
  индекс по внешнему ключу.
- Пользователь — `apps/backend/src/users/`, JWT-guard `auth/jwt-auth.guard.ts`, `req.user`.

**Фронтенд — что переиспользуем:**

- `composables/useThemeMode.ts` — образец SSR-safe чтения cookie (`useCookie('nuxt-color-mode')`
  + `useColorMode()`), тот же приём нужен для cookie активного профиля;
- `useAuth()` (данные пользователя для профиля в рейле), `useApi()`;
- `@nuxt/fonts` уже раздаёт все 4 шрифта; `nuxt.config.ts` править не нужно.

**Документы, которые станут неверными:** `DESIGN.md` §1–2 («полупрозрачного стекла в продукте нет»,
«чистые темы — дефолт, кастомизации нет», «`/preview` — единственное исключение»), §6 (гейты),
`docs/tutor/10-decisions.md` (нет решения про кастомизацию), `docs/testing.md` (визуальные эталоны
теперь зависят от профиля), `docs/areas/frontend-structure.md`, `docs/tutor/90-state.md`.

---

## Acceptance criteria

### A. Профили на сервере

1. **Сущность и миграция.** Новая таблица `theme_profiles`: `id`, `user_id` (FK → `users`, индекс,
   `onDelete: CASCADE`), `name` (varchar 40), `settings_json` (text), `created_at`, `updated_at`.
   Миграция `AddThemeProfiles` в стиле соседних (`up`/`down`), работает на SQLite и Postgres.
2. **Модуль `theme-profiles`** по образцу `settings/`: entity, dto, service, controller, регистрация
   в `app.module.ts`. Все ручки под `JwtAuthGuard`, префикс `/api`:
   - `GET /api/theme-profiles` → `{ items: [{ id, name, settings, createdAt, updatedAt }], limit: 3 }`
     (порядок — по `updatedAt desc` или `id asc`, стабильный);
   - `POST /api/theme-profiles` `{ name, settings }` → `201` + профиль; **4-й профиль → `409`**
     с телом `{ code: 'PROFILE_LIMIT', message }`; имя обязательно (1–40 символов после `trim`);
   - `PATCH /api/theme-profiles/:id` `{ name?, settings? }` → обновлённый профиль; чужой id → `404`
     (не `403`: не подтверждаем существование чужих записей);
   - `DELETE /api/theme-profiles/:id` → `204`; чужой id → `404`.
3. **Валидация настроек по белому списку** (как в `SettingsService`): неизвестный набор/шрифт/режим
   фона/узор, отсутствующие поля, битый JSON → **дефолт** (`DEFAULT_TUNE`), а не `500`; ответ всегда
   содержит корректный объект. Допустимые значения перечислены в одном месте (общий
   `utils/theme-tune.ts` на фронте и константы в сервисе — синхронность проверяется тестом).
4. **Лимит 3 проверяется на сервере** (счёт в транзакции/после `trim`), а не только в UI;
   на 3 профилях `POST` отвечает `409`, `PATCH`/`DELETE` работают.
5. **Пользовательская изоляция**: профили пользователя A не видны и не редактируются пользователем B
   (e2e/юнит-проверка на `404`).

### B. Активный профиль на устройстве

6. Активный профиль хранится **в cookie `theme_profile`** (id, `useCookie`, `sameSite: 'lax'`,
   `path: '/'`, год) — на каждом устройстве свой. Значение невалидного/удалённого id → «чистые темы»
   (без ошибки в консоли).
7. **Применение на SSR**: классы/переменные (акцент, заливка, плотность, фон, узор, шрифт, `.surface-glass`)
   проставляются на `<html>` **сервером** за один проход (по образцу `nuxt-color-mode`), поэтому нет
   вспышки «чистой темы» перед профилем и нет ошибок гидрации: на `/`, `/cards`, `/dictionary`, `/chat`,
   `/reading`, `/progress` консоль чистая при выбранном профиле (и при светлой, и при тёмной теме).
8. Профиль применяется **на всех страницах приложения**: рабочие разделы, `/login`, гостевая `/`,
   оболочка и админка (у админки свой лейаут, но токены общие). Настройки влияют только на вид.
9. «Чистые темы» = активный профиль отсутствует (cookie удалена, классы сняты) — **без удаления**
   самих профилей; состояние дефолтное (плотность 100%, узора нет, шрифт/акцент продукта).

### C. Панель настроек в продукте

10. В шапке на каждом экране оболочки — кнопка `i-lucide-sliders-horizontal` (ghost, `aria-label`
    «Настройки вида»), открывающая `UPopover` с панелью (перенос контролов из `/preview`):
    акцент (5 кружков), заливка полей + плотность (свои значения для светлой/тёмной темы),
    фон (тема/цвет/узор/фото + «Загрузить»), цвет фона + насыщенность, узор + цвет + прозрачность
    (показывать только когда узор выбран), шрифт, «Вернуть чистые темы». Высота `max-h-[70vh]`,
    прокрутка внутри, ширина ~288px.
11. **Управление профилями в той же панели**: список профилей (до 3) с выбором активного,
    «Создать профиль», переименование, удаление (с подтверждением), сохранение правок
    (явная кнопка «Сохранить» либо автосейв с индикатором — выбрать одно; правки не теряются при
    закрытии панели/перезагрузке). При 3 профилях «Создать» disabled с подсказкой «Достигнут лимит
    3 профиля», а `409` сервера показывается человеческим текстом.
12. **Своё фото фона**: загрузка через `POST /api/files` — только `image/png|jpeg|webp`, лимит **2 МБ**;
    клиент проверяет `accept` и размер до отправки, сервер — реальный лимит (`limits`), при превышении
    понятная ошибка в панели (не в консоль); в профиле хранится ссылка/`fileId`; удаление фото из
    профиля не ломает другие профили (поведение описать в `docs/testing.md`); фон не перехватывает
    клики и не создаёт горизонтального скролла.
13. Доступность панели: все элементы фокусируемы, `aria-pressed` у кружков/чипов, `Escape` закрывает,
    цели клика ≥ 36×36 (в том числе на 390px), подписи групп читаются скринридером.

### D. Документация и решения

14. `DESIGN.md`: §1–2 переписаны — «стекло» управляется плотностью заливки профиля (дефолт 100%,
    сплошной фон), кастомизация — продуктовый функционал; §4/§6 — состав панели и гейты;
    §8 — грабли (blur/контраст 5 акцентов/шрифты).
15. Новое решение **D30** в `docs/tutor/10-decisions.md`: кастомизация темы — профили на сервере
    (≤ 3 на пользователя), активный профиль выбирается на устройстве; следствия для `D28`.
16. `docs/testing.md` — как тестировать профили (создание/лимит/переключение/фото/чистые темы),
    что визуальные эталоны снимаются на чистых темах, как обновлять эталоны;
    `docs/areas/frontend-structure.md` — карта слоёв (токены → профиль → панель → оболочка),
    `docs/areas/env-vars.md` — если лимит размера станет переменной; `docs/tutor/90-state.md`.

### E. Проверки и тесты

17. `npm run typecheck` (frontend + backend) — 0 ошибок.
18. `npm run design:check:local` и `design:check:local:auth` — axe 0 critical/serious, консоль 0,
    `requestfailed` 0, горизонтального скролла 0 на 12 маршрутах × 390/768/1440 × обе темы;
    `--accent` для всех 5 акцентов — без новых проблем.
19. Новый `e2e/tests/theme-profiles.spec.ts`: создать 3 профиля, 4-й → сообщение о лимите
    (и `409` в API), переключение профиля меняет `--ui-primary`/заливку на **другой** странице после
    перезагрузки, «чистые темы» снимают настройки (профили остаются), активный профиль переживает
    перезагрузку, загрузка фото 2 МБ проходит, файл > 2 МБ → ошибка, удаление активного профиля →
    чистые темы.
20. `design-surfaces.spec.ts` актуализирован под полупрозрачность/плотность (в задаче 02 его
    ожидания могли остаться валидными только для плотности 100% — проверить и дописать кейс);
    остальные спеки (`shell-rail`, `today-home`, `page-titles`, `cards-srs`, `dictionary`,
    `reading-library`, `reader-word-lookup`, `progress-drills`, `chat-sessions-profile`, `basic`,
    `theme-tokens`) — зелёные.
21. `npm run test:visual` — зелёный на чистых темах; если эталоны менялись — пересозданы осознанно
    с объяснением в отчёте.

---

## Подсказки по реализации

- Порядок: (1) сущность+миграция+сервис+контроллер с валидацией и лимитом (можно сразу API-e2e),
  (2) `utils/theme-tune.ts` на фронте (вынести `DEFAULT_TUNE`/`normalizeTune`/`LEGACY_*`/списки
  наборов из `preview.vue`, чтобы продукт и примерка не разъезжались), (3) `useThemeProfile()`
  (cookie id + `useFetch` списка) и SSR-применение классов на `<html>`, (4) `ThemePanel.vue`
  (контролы + управление профилями), (5) фото, (6) доки и тесты.
- SSR-применение: удобный вариант — серверный плагин/`app.vue`-хук, который читает cookie и делает
  `useHead({ htmlAttrs: { class: ... , style: ... } })` с вычисленными классами (`accent-*`, `fill-*`,
  `wash-*`, `pattern-*`, `font-*`, `surface-glass`). Тогда клиенту нечего «догонять» и гидрация чистая.
- Cookie хранит **id**, а не настройки: правки профиля на другом устройстве подхватываются при
  следующем заходе (это и есть смысл «профилей вместо cookie с настройками»).
- Лимит 3 — в `ThemeProfilesService.create()`: `countByUser` + проверка, ответ `409` с
  `code: 'PROFILE_LIMIT'`; UI переводит код в текст «Достигнут лимит 3 профиля», не показывая
  сырой ответ.
- Валидация: один белый список значений; неизвестное → дефолт (как `SettingsService`). Обязательно
  проверять числа плотности/насыщенности/прозрачности (0–100, целые) — иначе в CSS уедет `NaN%`.
- Фото: `POST /api/files` возвращает запись файла (`id`, `url`); в `settings_json` профиля хранить
  `{ fileId, url }`; `accept="image/png,image/jpeg,image/webp"`, размер проверять дважды; при
  удалении профиля файл не удалять автоматически (другой профиль может ссылаться) — описать в доке.
- Панель: переносить контролы из `preview.vue`, но **не импортировать** `preview.vue` в продукт и
  наоборот — `/preview` остаётся независимым эталоном макета (свой cookie `preview-tune`).
- Blur держать только при плотности < 100% (класс `.surface-glass` из задачи 02) — на длинных
  списках (`/reading/:id`, `/chat/:id`) проверить кадры/прокрутку руками или через
  `design-check` (там же замер консоли).
- Не забыть: `useCookie` для `theme_profile` должен быть доступен и на сервере (без `import.meta.client`),
  иначе будет вспышка дефолта.
- Стенд `:3000/:3001` уже поднят — не перезапускать; для миграций на dev `DB_SYNCHRONIZE=true`
  обычно достаточно перезагрузки бэкенда, но если бэкенд запущен из `dist/` — согласовать с
  владельцем перед пересборкой/перезапуском.

## Проверка

```bash
cd /srv/projects/english-coach
npm run typecheck

# API профилей
NO_PROXY='localhost,127.0.0.1,::1' curl -s -c /tmp/c -X POST localhost:3000/api/auth/login \
  -H 'content-type: application/json' -d '{"login":"admin","password":"admin123"}' >/dev/null
NO_PROXY='localhost,127.0.0.1,::1' curl -s -b /tmp/c localhost:3000/api/theme-profiles
NO_PROXY='localhost,127.0.0.1,::1' curl -s -b /tmp/c -X POST localhost:3000/api/theme-profiles \
  -H 'content-type: application/json' -d '{"name":"Моя тема","settings":{}}'

# числа вида и контраст акцентов
NO_PROXY='localhost,127.0.0.1,::1' npm run design:check:local
NO_PROXY='localhost,127.0.0.1,::1' npm run design:check:local:auth
for a in indigo teal green brown orange; do
  NO_PROXY='localhost,127.0.0.1,::1' node scripts/design-check.mjs --auth --no-shots --accent "$a" \
    --widths 1440 --themes light,dark --url http://localhost:3000/design
done

# e2e
NO_PROXY='localhost,127.0.0.1,::1' npm run test:e2e -- theme-profiles
NO_PROXY='localhost,127.0.0.1,::1' npm run test:e2e -- shell-rail design-surfaces theme-tokens
NO_PROXY='localhost,127.0.0.1,::1' npm run test:e2e -- today-home page-titles cards-srs dictionary chat-sessions-profile

# визуальные эталоны — на чистых темах
NO_PROXY='localhost,127.0.0.1,::1' npm run test:visual
```

---

## Реализация (batch, 2026-12-05)

- **Что сделано**:
  - **Бэкенд**: сущность `theme_profiles` (+миграция `AddThemeProfiles1796800000000`, FK на пользователя с `CASCADE`, индекс), модуль `theme-profiles` — `GET/POST/PATCH/DELETE /api/theme-profiles` под `JwtAuthGuard`, серверный лимит **3** (`409 { code: 'PROFILE_LIMIT' }`), `404` на чужой id, порядок `id ASC`, валидация настроек по белому списку (битое → дефолт), `PATCH` сливает с текущими. `POST /api/files`: изображения ≤ **2 МБ** и только png/jpeg/webp (`413`/`400` с русским текстом), прочие файлы до 100 МБ; **локальное хранилище как fallback**, когда S3 не настроен (`UPLOADS_DIR`, по умолчанию `apps/backend/data/uploads`), `presigned-*` → `501`.
  - **Фронтенд**: `app/utils/theme-tune.ts` (белый список-зеркало, `DEFAULT_TUNE`, `normalizeTune`, `tuneToHtmlClasses/InlineStyle/Backdrop`), `app/composables/useThemeProfile.ts` (cookie `theme_profile` = id на год, черновик `theme_draft`, CRUD, человеческие тексты ошибок), `app/plugins/theme-profile.ts` (SSR: классы и переменные на `<html>` через `useHead` — без вспышки и ошибок гидрации), `app/components/ThemePanel.vue` (кнопка «Настройки вида» 36×36 в шапке, `UPopover` 288px/70vh, контролы + профили, «Сохранить» + черновик, disabled «Создать» при 3), `app/components/ThemeBackdrop.vue` (слой холста/узора/фото, `pointer-events-none`). Чистые темы = **без классов и inline-переменных** на `<html>`.
  - **Контраст**: текстовый токен `--accent-text` (все 5 акцентов AA в светлой теме на `/admin`), `--ui-text-muted: slate-300` под `fill-pine`/`fill-plum` в тёмной (`:is` вместо `:where` для приоритета над `.accent-*`).
- **Файлы**: `apps/backend/src/theme-profiles/**`, `migrations/1796800000000-AddThemeProfiles.ts`, `files/{files.controller,file.service,s3.config,local-storage,entities/file.entity}.ts`, `app.module.ts`, `database/entities.ts`, `.env` (`UPLOADS_DIR`), `.gitignore`; `apps/frontend/app/{utils,composables,plugins,components,layouts,assets/css/main.css,app.vue}`; `e2e/tests/theme-profiles.spec.ts` (новый, 9), `e2e/tests/reading-library.spec.ts` (устойчивый заголовок), 6 эталонов.
- **Приёмка вида**: PASS (3 итерации). Панель 288×630 с внутренней прокруткой, кнопка 36×36, `aria-pressed`, `Escape`; SSR-классы при активном профиле на 14 конфигурациях, консоль 0; axe 0 critical/serious после правок контраста (`/admin` light 4.77–7.73, `fill-pine`/`plum` 4.89–9.10); фото 3 МБ → текстовая ошибка в панели, 0 запросов.
- **E2E**: функциональные **72/72** (`theme-profiles` 9, `theme-tokens` 6, `design-surfaces`, `shell-rail`, `today-home`, `page-titles`, `cards-srs`, `dictionary`, `chat-sessions-profile`, `reading-library`, `reader-word-lookup`, `progress-drills`, `basic`); `test:visual` 6/6 дважды (эталоны пересозданы от финального состояния).
- **Docs**: `DESIGN.md` §1–2 (стекло через плотность, кастомизация — фича) + §4 панель + §5 + §6 + §8, `docs/tutor/10-decisions.md` (**D30**), `docs/testing.md`, `docs/areas/{frontend-structure,backend-api-structure,backend-modules,database-structure,database-entities-learning,env-vars}.md`, `docs/context-index.md`, `docs/tutor/90-state.md`.
- **Коммит**: `c3b129b`.
- **Проверка**: `typecheck` (front+back) OK, `build:backend`/`build:frontend` OK, живой API (`409`/`404`/`413`/`201`), e2e зелёно.
- **Решения/риски**: гость видит чистые темы — профили принадлежат пользователю, ручка под JWT (осознанно, зафиксировано в доках); `bg: 'image'` без фото → холст темы; файл фото при удалении профиля не удаляется (может быть занят другим профилем); Postgres-ветка миграции локально не прогонялась; `test:visual` снимается на чистых темах.
