В настройках шрифт текста и заголовков мелкий — сделать чуть больше. Сейчас заголовки блоков 14px,
а почти все пояснения 12px; на экране настроек это читается как «мелкий служебный текст».

---

## Контекст (анализ кода)

- `apps/frontend/app/pages/settings.vue`:
  - заголовки пяти блоков — `<h2 class="text-sm font-medium text-highlighted">`
    (`Повторение`, `Занятия`, `Модели`, `Аккаунт`, `Внешний вид`);
  - описания под ними и подписи строк аккаунта — `text-xs` / `text-sm`;
  - строки «Логин» / «Роль» — `surface-row ... text-sm`.
- `apps/frontend/app/components/settings/CardsLimit.vue` — пояснение «От 1 до 200…» — `text-xs`.
- `apps/frontend/app/components/settings/LlmModels.vue` — пояснение «Все модели в списке
  бесплатные…» — `text-xs`.
- `apps/frontend/app/components/settings/ChatMode.vue` — пояснение под режимом — `text-xs`.
- `apps/frontend/app/components/settings/PasswordForm.vue` — «Минимум 4 символа» — `text-xs`.
- `DESIGN.md` §3: база 16px, шкала `text-xs` (метки/подписи) → `text-sm` (вторичный текст) →
  `text-base` (основной) → `text-lg`/`text-2xl`/`text-4xl` (заголовки секции/страницы).
  Промежуточные размеры не выдумываем. `text-xs` уместен для меток-надзаголовков, но не для
  основного пояснения блока.
- Страница уже адаптивна: секции — `surface-panel p-4` в сетке `lg:grid-cols-2`; увеличение
  шрифта не должно ломать сетку и приводить к горизонтальному скроллу на 390.

## Acceptance criteria

- Заголовки блоков «Настройки» — `text-base` (16px) вместо `text-sm` (14px), вес остаётся
  `font-medium` (или `font-semibold` по правилу заголовков `DESIGN.md`, но без `font-bold`).
- Пояснения под заголовками блоков — `text-sm` (14px) вместо `text-xs`; это касается пяти секций
  в `settings.vue`.
- Пояснения в компонентах настроек (`CardsLimit`, `LlmModels`, `ChatMode`, `PasswordForm`) —
  `text-sm` вместо `text-xs`, если это предложение для владельца, а не метка-надзаголовок.
- Строки аккаунта («Логин», «Роль») — основной текст `text-base`, значения — `font-medium`.
- Ошибки/предупреждения (`UAlert`) не уменьшаются: их размеры — штатные Nuxt UI.
- Вёрстка не разъезжается: на 1440 блоки остаются в две колонки, на 390 текст переносится,
  горизонтального скролла нет; кнопки и поля не обрезаются.
- Соблюдена шкала `DESIGN.md`: никаких `text-[13px]`, `text-[15px]` и локальных `style`
  `font-size`.
- e2e `settings.spec.ts` не падает; желательно добавить проверку вычисленного `font-size`:
  `h2` блока ≥ 16px, описание ≥ 14px (по `getComputedStyle`), чтобы регрессия не вернулась.

## Подсказки по реализации

- Правки — **только фронтенд** (`pages/settings.vue`, `components/settings/*.vue`).
- Замените классы точечно, не меняя структуру и отступы: `text-sm` → `text-base` у `h2`,
  `text-xs` → `text-sm` у `p`-описаний и пояснений. `text-muted` и `mt-1` оставьте.
- Проверьте, что внутри `UFormField description` (LlmModels) размер задаётся самим компонентом —
  если он остаётся мелким, задайте `:ui="{ description: 'text-sm' }"` или оберните текст в `<p
  class="text-sm text-muted">` по образцу других блоков.
- Не трогайте глобальные токены шрифта: задача только про экран настроек, `text-base`/`text-sm`
  — штатные ступени.
- Если после правки блоки стали заметно выше — это ожидаемо; не компенсируйте уменьшением
  отступов ниже 8px.

## Проверка

- `npx vue-tsc --noEmit` в `apps/frontend`.
- Визуально на 1440 и 390: заголовки и пояснения читаются, нет обрезаний и горизонтального скролла.
- `npx playwright test e2e/tests/settings.spec.ts e2e/tests/design-surfaces.spec.ts --workers=1`
  (если стенд поднят).

---

## Реализация (batch, 2026-12-12)

- **Что сделано**: `h2` пяти блоков `/settings` — `text-base` (16px, `font-medium`); описания под заголовками и пояснения в `CardsLimit`/`LlmModels`/`ChatMode`/`PasswordForm` — `text-sm` (14px); строки аккаунта «Логин»/«Роль» — `text-base`, значения `font-medium`. `UAlert` не тронут, произвольных размеров (`text-[13px]` и т.п.) нет. В `DESIGN.md` §3 зафиксирована граница: заголовок блока — `text-base`, вторичный текст — не мельче `text-sm`.
- **Файлы**: `apps/frontend/app/pages/settings.vue`, `apps/frontend/app/components/settings/{CardsLimit,ChatMode,LlmModels,PasswordForm}.vue`, `e2e/tests/settings.spec.ts`, `DESIGN.md`, `docs/testing.md`, `docs/areas/frontend-structure.md`, `docs/tutor/90-state.md`.
- **E2E**: `e2e/tests/settings.spec.ts` (6 кейсов, 2 новых — computed font-size, «ничего мельче 14px в main») + `design-surfaces` — 11 тестов зелёно.
- **Вид**: PASS (средний уровень, 390/768/1440 × light + dark; h2 16px/500, описания 14px, текста <14px — 0, скролла нет, axe 0 critical/serious).
- **Docs**: обновлены (см. выше).
- **Коммит**: см. `git log -- tasks/done/settings_typography_readability.md`.
- **Проверка**: `vue-tsc --noEmit` OK, e2e зелёно.
