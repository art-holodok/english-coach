Доводка после приёмки этапа 9 (2026-12-24): расхождения, найденные e2e-прогоном и прод-приёмкой вида.

## Контекст

- **`POST /api/planner/plan/propose` отвечает `201`**, а e2e `planner-plan.spec.ts` (3 кейса) и
  контракт ждут `200`: у `@Post('plan/propose')` в `planner.controller.ts` нет `@HttpCode(200)`
  (NestJS по умолчанию отдаёт 201 на POST; ручка ничего не создаёт, а возвращает расчёт).
- **`/design` гостем: ошибка консоли `401`** — `pages/design.vue` монтирует
  `<ChatProfileForm :profile="demoProfile" />`, а `components/chat/ProfileForm.vue:82` безусловно
  зовёт `loadSuggestedTopics()` → `GET /api/progress` (строка ~75) даже без авторизации/в демо.
  Другие демо-компоненты (`PlanSurvey`, `GoalForm`) в демо-режиме запросы не шлют.
- **`components/cards/RatingButtons.vue:89`** — `<span class="text-xs font-normal opacity-80">`:
  на тёмной теме контраст 4.41:1 < 4.5:1 (axe serious на `/design`, 3 конфигурации тёмной темы).
  Убрать `opacity-80` (или заменить на токен с ≥4.5:1); тот же компонент на `/cards` (режим продукции).
- **Мелкие нарушения порога клика 36×36 (DESIGN.md §5)** — baseline, не блокируют, но чинятся одной строкой:
  - `pages/login.vue:86` — ссылка «Вернуться на главную» (`size="sm"` → 28px): сделать зону ≥36px
    (`size="md"`/`max-lg:min-h-9`);
  - `pages/reading/index.vue:173` — кнопка «Выбрать файл» в пустом состоянии 145×32: добавить
    `max-lg:min-h-9`;
  - `pages/design.vue:685` — образцы кнопок `primary`/`secondary`/`success` 32px на 390: добавить
    `max-lg:min-h-9` (как требует §5 для `size="md"`).

## Критерии приёмки

- `POST /api/planner/plan/propose` отвечает `200`; `planner-plan.spec.ts` (модельные ветки) зелёный
  без правки ожиданий.
- `/design` гостем — 0 ошибок консоли/запросов: `ProfileForm` в демо (или без авторизации) не зовёт
  `loadSuggestedTopics`/`GET /api/progress`.
- Контраст текста в `RatingButtons` на тёмной теме ≥ 4.5:1 (`design-check` по `/design` — 0 serious axe).
- Зоны клика указанных элементов ≥ 36×36 на ширине ≤ 768 (390/768).
- `npm run typecheck`; e2e `planner-plan`, `cards-production-ui`, `settings`, `design-surfaces`;
  `design-tester` PASS: `/design` (гость, 390/768/1440 × светлая/тёмная), `/login` 390, `/reading`
  (пустое состояние, 390), `/cards` (режим продукции на стабах — опционально).

## Подсказки

- `apps/backend/src/planner/planner.controller.ts` — импорт `HttpCode` из `@nestjs/common`,
  `@HttpCode(200)` над `@Post('plan/propose')`; комментарий в шапке контроллера — статус 200.
- `apps/frontend/app/components/chat/ProfileForm.vue` — посмотреть, как `PlanSurvey.vue`/`GoalForm.vue`
  определяют демо/авторизацию (проп `demo` или `useAuth`), повторить тот же приём; `pages/design.vue`
  передать проп.
- `RatingButtons.vue` — проверить `text-inverted` на `primary` без `opacity-80` (тёмная 5.98:1,
  светлая 6.29:1).

---

## Реализация (2026-12-24)

- **маршрут**: полный (бэкенд + 5 UI-файлов, разные слои).
- **что сделано**: `@HttpCode(200)` на `POST plan/propose` (`planner.controller.ts`); `ProfileForm.vue` — проп `demo?: boolean`, в демо не зовёт `loadSuggestedTopics()` (`design.vue` передаёт `demo`); `RatingButtons.vue` — убран `opacity-80` у подписи интервала; зоны ≥36×36 на ≤768: ссылка на `/login` (`max-lg:min-h-9`), кнопка «Выбрать файл» на `/reading`, образцы кнопок на `/design` (цветные/вариантные ряды).
- **проверено**: `tsc --noEmit` / `vue-tsc --noEmit` — чисто; `design-tester` PASS: `/design` гостем 6 конфигураций — 0 консоли/запросов, 0 critical/serious axe, overflowX 0; `/login` 390/768 — ссылка 184×36; `/reading` (auth, пустое состояние) — кнопка 153×36; прод после перевыкладки: 18 конфигураций — 0 консоли, 0 critical/serious axe, overflowX 0; e2e `planner-plan` зелёный.
- **коммит**: см. `git log` (feat/fix этапа 9).
- **остаточные риски**: baseline-замечания скрипта `design-check` на `/design` (демо-шкала xs/sm/md и clip-ложные `UProgress`) — не дефекты правки, см. задачу бэкапов.
