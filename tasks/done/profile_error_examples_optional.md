В форме частых ошибок (панель «Настройки профиля» в занятии) поле «Пример» сейчас обязательно:
без него форма не сохраняется. Нужно сделать пример необязательным — достаточно темы. Плюс по
клику/фокусу в поле «Тема» показывать список проблемных тем, которые уже зафиксировал репетитор,
чтобы тему можно было выбрать из списка, а не вспоминать вручную.

---

## Контекст (анализ кода)

**Фронтенд — форма:**

- `apps/frontend/app/components/chat/ProfileForm.vue` — блок «Частые ошибки»: строки `kind` +
  `example`. Сейчас:
  - `filledErrors` считает строку заполненной, если заполнено **хоть что-то**;
  - `validationError` требует `!row.kind || !row.example` → «У каждой ошибки нужны и тема, и
    пример»;
  - `patch` отправляет `errors` как `{ kind, example, lastSeen }`;
  - поля — `UInput` с placeholder «Тема: артикли» и «Пример: I go to the school».
- `apps/frontend/app/components/chat/ProfilePanel.vue` — панель загружает профиль
  (`GET /api/profile`) при открытии и передаёт его в `ProfileForm`; форма создаётся только после
  загрузки, поэтому запрос тем можно делать в `ProfileForm` на setup.
- `apps/frontend/app/utils/chat.ts` — `ProfileError { kind, example, lastSeen }`,
  `PROFILE_LIMITS` (kind 40, example 200); пример — строка, может быть пустой.

**Бэкенд — валидация и хранение:**

- `apps/backend/src/profile/dto/update-profile.dto.ts` — `ProfileErrorDto.example`:
  `@IsString`, `@MinLength(1)`, `@MaxLength(200)`; `kind` обязателен.
- `apps/backend/src/profile/profile.service.ts`:
  - `update()` фильтрует `error.kind.length > 0 && error.example.length > 0` — запись без примера
    **выбрасывается**;
  - `readErrors()` тоже пропускает записи без `example`.
- `apps/backend/src/chat/prompt.service.ts` — в промпт уходит
  `• ${kind} — пример: «${example}»`; для пустого примера нужен другой формат.

**Откуда брать темы, зафиксированные репетитором:**

- `GET /api/progress` (`apps/backend/src/errors/progress.controller.ts`,
  `ProgressService.overview()`) отдаёт `topics: ProgressTopic[]` — темы из журнала `error_events`
  с `code`, `labelRu`, `events`, `status` (`problem` / `improving` / `closed`),
  `currentPer100Words`, `lastSeen`. Это именно то, что «зафиксировал репетитор» в занятиях и
  повторениях.
- `GET /api/progress/focus` — только top-2 темы в фокусе (мало для выбора).
- `GET /api/progress/topics` — справочник всех тем с подписями (`code`, `labelRu`, `weight`,
  `active`), но без факта «эта тема реально встречалась».
- Типы фронта — `apps/frontend/app/utils/progress.ts` (`ProgressOverview`, `ProgressTopic`).
- Страница «Прогресс» уже использует этот ответ и фильтрует темы; образец — `pages/progress/index.vue`.

## Acceptance criteria

- В форме профиля строка ошибки сохраняется, если заполнена **только тема** (`kind`), пример
  может быть пустым. `example: ''` / отсутствие `example` не блокирует сохранение.
- `PATCH /api/profile` с `{ errors: [{ kind: 'артикли' }] }` и
  `{ errors: [{ kind: 'артикли', example: '' }] }` отвечает `200`; тема сохраняется и
  возвращается в `GET /api/profile`. Запись без темы (`kind: ''`) по-прежнему `400`.
- Пример, если он есть, сохраняется как раньше (trim, обрезка до 200); превышение 200 символов —
  `400`. Обязательность `example` убрана и в DTO, и в сервисе, и в форме.
- В промпте репетитора тема без примера выглядит корректно: `• артикли` (без «пример: «»»);
  с примером — как сейчас. Промпт остаётся читаемым, без пустых кавычек.
- В форме поле «Пример» подписано как необязательное (placeholder/подсказка «Пример
  (необязательно)»), ошибка «нужны и тема, и пример» удалена; ошибка остаётся только для пустой
  темы/превышения лимитов.
- По клику или фокусу в поле «Тема» открывается список тем, зафиксированных репетитором:
  из `GET /api/progress` берутся темы с `events > 0` и `status !== 'closed'`, в приоритете
  «темы в фокусе» и `problem`, затем `improving`; в списке — русские подписи `labelRu`.
  Выбор пункта заполняет `kind`; поле остаётся редактируемым (можно ввести свою тему).
- Темы, уже выбранные в других строках, не предлагаются повторно или помечены как выбранные.
  Если записей нет или запрос `/progress` упал — список просто не показывается, форма работает
  как обычный ручной ввод (без блокирующей ошибки).
- Список не мешает вводу: `UInputMenu` (autocomplete) или эквивалент; клавиатура (стрелки/Enter/
  Escape) работает, зона нажатия ≥36×36, на 390 список не вылезает за экран.
- e2e `chat-sessions-profile.spec.ts` обновлён: контракт `GET/PATCH /api/profile` допускает
  пустой пример; добавлен кейс «тема без примера сохраняется»; проверка «у каждой ошибки есть
  пример» удалена. UI-проверка подсказок — по возможности (если в стенде есть темы), иначе
  API-кейс.
- `docs/areas/chat.md` (раздел про профиль) и, при необходимости, `docs/areas/errors.md`
  обновлены: пример необязателен, темы подсказываются из журнала.

## Подсказки по реализации

- Правки **фронт + бэк**: `apps/backend/src/profile/dto/update-profile.dto.ts`,
  `apps/backend/src/profile/profile.service.ts`, `apps/backend/src/chat/prompt.service.ts`,
  `apps/frontend/app/components/chat/ProfileForm.vue` (+ типы `utils/chat.ts`, e2e).
- DTO: у `example` оставьте `@IsOptional()`, `@Transform(trim)`, `@IsString`, `@MaxLength(200)`;
  уберите `@MinLength(1)`. В сервисе: `example: String(error.example ?? '').trim().slice(...)`,
  фильтр — только по `kind`.
- `readErrors`: сохраняйте запись, если `kind` непустой; `example` может быть `''`. Это важно для
  старых строк и для `lastSeen`.
- Промпт: `error.example ? \`  • ${kind} — пример: «${example}»\` : \`  • ${kind}\``.
- Подсказки тем: в `ProfileForm` один `useApi().request<ProgressOverview>('/progress')` на setup
  (или `useAsyncData` с уникальным ключом), ошибку запроса гасите в `null` — форма не должна
  зависеть от прогресса. Отфильтруйте `events > 0 && status !== 'closed'`, отсортируйте
  `focus` → `problem` → `improving`, ограничьте 10–12 пунктами. Для `UInputMenu` используйте
  `:items="topicItems"`, `open-on-focus`, `open-on-click`, `:reset-search-term-on-blur="false"`,
  чтобы выбранная подпись оставалась в поле; `aria-label` сохраните по образцу текущего поля.
- Не добавляйте отдельный эндпоинт ради подсказок: `/progress` уже отдаёт нужные темы. Если
  запрос тяжёлый, допустим лёгкий `GET /api/progress/topics?used=1`, но это отдельное решение.
- При выборе темы не перезаписывайте `lastSeen` вручную: сервер поставит текущую дату, если поле
  не прислано (как сейчас).

## Проверка

- `npx tsc --noEmit` в `apps/backend`, `npx vue-tsc --noEmit` в `apps/frontend`.
- `npx playwright test e2e/tests/chat-sessions-profile.spec.ts --workers=1` (если стенд поднят).
- Ручной сценарий: открыть занятие → «Настройки профиля» → «Добавить» ошибку → ввести только
  тему → сохранить → перезагрузить: тема на месте, пример пустой; клик в поле темы показывает
  темы из журнала (если они есть), выбор заполняет поле.

---

## Реализация (batch, 2026-12-12)

- **Что сделано**: пример в частых ошибках профиля стал необязательным — `ProfileErrorDto.example` теперь `@IsOptional()` + `@MaxLength(200)` (без `@MinLength`), `ProfileService.update()` фильтрует записи только по `kind`, `readErrors()` сохраняет запись с пустым примером; `PromptService` пишет тему без примера как `• артикли (замечено 02.01.2026)` без пустых кавычек. В `ProfileForm.vue` поле «Тема» заменено на `UInputMenu mode="autocomplete"` с подсказками из `GET /api/progress` (темы `events > 0` и не `closed`, порядок фокус → problem → improving, до 12 пунктов, русские `labelRu`, занятые в других строках исключаются; сбой запроса гасится — форма работает как ручной ввод). Подпись «Пример (необязательно)», ошибка «нужны и тема, и пример» удалена, осталась «есть пример без темы».
- **Файлы**: `apps/backend/src/profile/dto/update-profile.dto.ts`, `apps/backend/src/profile/profile.service.ts`, `apps/backend/src/chat/prompt.service.ts`, `apps/frontend/app/components/chat/ProfileForm.vue`, `apps/frontend/app/utils/chat.ts`, `e2e/tests/chat-sessions-profile.spec.ts`, `docs/areas/{chat,errors,frontend-structure}.md`, `docs/testing.md`, `docs/tutor/{90-state,91-history}.md`, `docs/context-index.md`.
- **E2E**: `e2e/tests/chat-sessions-profile.spec.ts` — 12 кейсов зелёно (API: тема без примера, `example: ''`, trim, границы 200/201, 400 без темы; UI: подсказки через `page.route`-стабы, выбор, своя тема, 390); `--repeat-each=2` — 24/24 (флака нет); `progress-drills` + `error-tracking` — 13/13.
- **Вид**: PASS (средний уровень; 1 итерация починки — шеврон `UInputMenu` был 32×36, расширен до 36×36). 390/768/1440 × light/dark, axe 0 critical/serious, сценарий «только тема → сохранить → перезагрузить» подтверждён.
- **Побочно**: починен `waitForHydration` в e2e (ждал `__vue_app__` до гидрации — первый клик проглатывался) и strict-mode локаторы панели.
- **Проверка**: `tsc --noEmit` (backend), `vue-tsc --noEmit` (frontend), сборки — OK; e2e зелёно.
