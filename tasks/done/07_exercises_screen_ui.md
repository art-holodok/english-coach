Экран упражнений (этап 7, D22) — **только фронтенд**: раздел «Упражнения» в рейле и
экран `/exercises`, который проходит дневной набор заданий, собранный бэкендом по рецептам
(`06_exercises_scaffold_backend.md`), с рендерерами на примитивах.

---

## Контекст (анализ кода, 2026-12-14)

- **Бэкенд из задачи 06** (сверь контракт по `apps/backend/src/exercises/exercises.controller.ts`
  перед началом): `GET /api/exercises/daily` → `{ date, reason?: 'no_lexemes', items:
  [{ itemId, recipeKey, renderer, lexemeId, prompt, steps }] }`; `POST /api/exercises/attempt`
  `{ attemptId, startedAt, answers: [{ itemId, answer }] }` → `{ results: [{ itemId, correct,
  expected }], correct, total, percent }`. Примитивы (`renderer`): `mask` (пропуск в
  предложении), `choice` (варианты), `typing` (ввод), `order` (перестановка слов).
  Правильных ответов в `prompt`/`steps` нет.
- **Рейл**: в `apps/frontend/app/utils/app-nav.ts` уже есть заглушка
  `{ label: 'Упражнения', icon: 'i-lucide-pen-line', soon: true }` — её надо включить
  (убрать `soon`, добавить `to: '/exercises'` и описание раздела для шапки/палитры), место —
  после «Карточек», перед «Словарём» (см. `navItems`).
- **Похожий экран уже есть**: `/progress/drill` (мини-отработки ошибок) — свой компонент
  «исправь предложение» с вводом и проверкой; переиспользуйте его приём (поле, «Проверить»,
  результат «верно/неверно + эталон»), но не ломайте его логику и его e2e.
- **Правила вида**: `DESIGN.md` §2 (цвет/контраст), §3 (клавиатура, `UFormField` с описанием,
  `size="lg"`, кнопки-пилюли, зоны ≥36×36), §5 (состояния, сегменты вместо свитчей),
  §7 (тема в cookie, SSR без прыжка); `pages_single_title` — один `h1` + одно описание;
  витрина `/design` — если добавляете новый компонент/вариант, покажите его там.
- **Клавиатура**: страница использует `defineShortcuts` (см. `/cards`), поэтому поле ввода
  должно быть с `usingInput: true`/локальными хендлерами, чтобы шорткаты не съедали ввод.

## Acceptance criteria

- **Раздел «Упражнения»** в рейле активен (`/exercises`), стоит после «Карточек» и до
  «Словаря», с иконкой `i-lucide-pen-line`, описанием для шапки/палитры; `title` вкладки
  «Упражнения · бренд»; один `h1` + одно описание.
- **Экран `/exercises`**: при загрузке берёт `GET /api/exercises/daily` и показывает задания
  по одному: прогресс («Задание 2 из 8»), подсказка-перевод, затем — задание своего
  примитива; кнопка «Проверить» (или `Enter`), после ответа — блок результата «Верно» /
  «Неверно» + эталон (`expected`, если ошиблись), затем «Дальше» (`Enter`), в конце — итог
  `correct/total/percent` и кнопка «Ещё раз» (новый `GET /daily`).
- **Рендереры примитивов** (по `renderer` из задания; набор данных — из `prompt`/`steps`):
  - `mask` — предложение с пропуском (`before` + пустой слот + `after`), ответ вводится или
    выбирается по данным задания;
  - `choice` — 4 варианта кнопками (клавиши `1..4` и клик), выбранный подсвечен, «Проверить»
    активна только при выборе;
  - `typing` — поле ввода (`UInput`, `size="lg"`), `Enter` — проверить (не отправлять форму
    дважды), мягкая проверка выполняется сервером (`POST /attempt`), не на клиенте;
  - `order` — слова вразброс чипами/кнопками, сборка ответа по клику (и/или
    `Backspace`/клик по выбранному слову — вернуть), «Проверить» активна, когда все слова
    расставлены; на 390 слова переносятся, горизонтального скролла нет.
- **Отправка попытки**: один `POST /api/exercises/attempt` на весь набор (в конце) **или**
  по одному ответу — выберите и обоснуйте; `attemptId` (uuid) генерируется один раз на
  прохождение, повторная отправка того же прохождения не плодит записи; ошибка сети —
  понятный алерт и «Отправить ещё раз», ответы не теряются.
- **Честные состояния**: `reason: 'no_lexemes'` / пустой список → «Пока нечего упражнять —
  добавьте слова в словарь» + ссылка на `/dictionary`; загрузка — скелетон; ошибка
  запроса — алерт и «Повторить»; набор пройден — итог; `percent` < 60 — нейтральная
  подсказка (без «провала»).
- **Вид и доступность**: 390/768/1440, светлая/тёмная; зоны ≥36×36; контраст по `DESIGN.md` §2
  (варианты, выбранный, «Верно»/«Неверно», эталон); нет горизонтального скролла и обрезки
  длинных слов/предложений (`break-words`); `focus-visible` видим у кнопок и поля;
  `disabled` у «Проверить» читается как неактивный.
- **Без регрессий**: `/progress/drill`, `/cards`, рейл и шапка работают как раньше;
  `pages_single_title`-e2e и `shell-rail` зелёные.
- **e2e** (пишет `e2e-writer`, `e2e/tests/exercises-ui.spec.ts` или дополнение к
  `exercises.spec.ts`): UI-кейс с `page.route`-моками `GET /api/exercises/daily` и
  `POST /api/exercises/attempt` — пройти набор из 3 заданий разных примитивов (`choice`,
  `typing`, `order`): выбор варианта → «Верно», ввод → «Неверно» + эталон, перестановка →
  «Верно», итог `2/3`, ровно один `POST /attempt` с `attemptId` и всеми ответами; кейс
  пустого состояния (`no_lexemes`); кейс клавиатуры (`1..4`, `Enter`); кейс 390 без
  горизонтального скролла.
- **Витрина `/design`**: если появился новый переиспользуемый компонент (например, карточка
  задания или чип перестановки) — показать его состояние на витрине.

## Подсказки по реализации

- Файлы: `apps/frontend/app/pages/exercises/index.vue`,
  `apps/frontend/app/components/exercises/{ExerciseCard,ChoiceAnswer,TypingAnswer,OrderAnswer,
  MaskAnswer,ExerciseResult}.vue` (можно меньше компонентов — лишь бы рендереры были
  отдельными и по ключу `renderer`), `apps/frontend/app/utils/exercises.ts` (типы
  `ExerciseItem`, `ExerciseAttempt`, `AttemptResult`, подписи примитивов),
  `apps/frontend/app/utils/app-nav.ts` (включить пункт).
- Данные ответа держите в `index.vue` (как `answer` в `/cards`), чтобы при ошибке сети
  ничего не терялось; при переходе к следующему заданию сбрасывайте ответ и результат.
- Проверка — только серверная (`POST /attempt`), на клиенте никаких «правильных ответов»:
  их просто нет в `prompt`/`steps`, поэтому не изобретайте локальную проверку.
- Не вводите локальных hex/произвольных значений/`!important`/новых радиусов у кнопок —
  только токены и пилюли из `app.config.ts`.
- Если контракт 06 в чём-то не совпал с описанным — не подгоняйте фронт под догадку:
  верните `NEEDINFO` с расхождением.

## Проверка

- `npx vue-tsc --noEmit` в `apps/frontend`.
- `npm run test:e2e -- e2e/tests/exercises-ui.spec.ts e2e/tests/progress-drills.spec.ts e2e/tests/shell-rail.spec.ts`.
- Приёмка вида: `/exercises` во всех состояниях (загрузка, `choice`, `typing`, `order`,
  результат «верно/неверно», итог, пусто), 390/768/1440, светлая/тёмная (`design-tester`).
- Ручной сценарий: `/exercises` → пройти набор → итог → «Ещё раз» → в БД
  `exercise_attempts` появились строки, повторный `attemptId` не создал дублей.
- Документация: `docs/areas/exercises.md` (раздел про экран), `docs/areas/frontend-structure.md`,
  `docs/testing.md` — обновляет `docs-maintainer`.

---

## Реализация (2026-12-14)

- **Маршрут**: полный — новая страница `/exercises`, 6 новых компонентов, правка роли кнопки
  в `app.config.ts`, витрина `/design`, рейл и e2e; объём больше fast lane.
- **Что сделано**:
  - `apps/frontend/app/pages/exercises/index.vue` — дневной набор (`GET /api/exercises/daily`),
    задания по одному с прогрессом «Задание N из M», фаза «ответ → Проверить → разбор →
    Дальше», итог `correct/total/percent` + «Ещё раз» (новый набор и новый `attemptId`),
    пустое состояние `no_lexemes` → ссылка на `/dictionary`, скелетон загрузки, алерт
    ошибки запроса с «Повторить» и ошибки отправки с «Отправить ещё раз» (ответы остаются
    в памяти, повтор уходит тем же `attemptId`); нейтральная подсказка при `percent < 60`.
  - Один `POST /api/exercises/attempt` на весь набор: `attemptId` (uuid) генерируется один
    раз на прохождение, сервер идемпотентен по нему; проверка только серверная — эталона
    в `prompt`/`steps` нет.
  - `apps/frontend/app/components/exercises/`: `ExerciseCard`, `ChoiceAnswer`, `MaskAnswer`,
    `TypingAnswer`, `OrderAnswer`, `ExerciseResult` — рендереры по ключу `renderer`;
    `apps/frontend/app/utils/exercises.ts` — типы и подписи примитивов.
  - Клавиатура через `defineShortcuts` (`usingInput` для поля): `1..4` — выбор варианта,
    `Enter` — «Проверить»/«Дальше», `Backspace` — вернуть последнее слово `order`.
  - `apps/frontend/app/utils/app-nav.ts` — пункт «Упражнения» включён, стоит после «Карточек»
    перед «Словарём», с иконкой `i-lucide-pen-line` и описанием для шапки/палитры.
  - `apps/frontend/app/pages/design.vue` — секция «Упражнения»: 4 рендерера + разбор
    «верно/с ошибкой».
  - `apps/frontend/app/app.config.ts` — `compoundVariants` для `primary`/`outline`:
    `hover:bg-primary-soft active:bg-primary-soft` вместо полупрозрачного `hover:bg-primary/10`
    (в тёмной теме на панели `text-primary` давал 4.2:1 при норме 4.5; стало 5.36 тёмная /
    5.62 светлая). Находка приёмки вида, правило — `DESIGN.md` §8.
- **Проверено**: `vue-tsc --noEmit` без ошибок типов (только известное предупреждение плагина
  `vue-router/volar/sfc-route-blocks`); e2e 29 passed — `exercises-ui.spec.ts` (4 кейса,
  моки `daily`/`attempt`), `exercises.spec.ts` (3), `progress-drills.spec.ts` (6),
  `shell-rail.spec.ts` (10), `page-titles.spec.ts` (3); `design-tester` PASS (12 конфигураций:
  `/exercises` и `/design` × 390/768/1440 × светлая/тёмная, 0 проблем, axe 0 critical/serious,
  горизонтального скролла нет, зоны ≥36×36 на `/exercises`, снимков 0).
- **Docs**: `docs/areas/exercises.md` (раздел про экран + контраст выбранного варианта),
  `docs/areas/frontend-structure.md`, `docs/testing.md`, `docs/context-index.md`,
  `docs/tutor/90-state.md`, `DESIGN.md` §8.
- **Коммит**: `a5c071e`.
- **Остаточные риски**: ручной сценарий «строки в `exercise_attempts` после прохождения»
  закрыт API-спекой `exercises.spec.ts` (реальный backend, идемпотентность по `attemptId`),
  а UI-спека мокает `POST`; baseline-замечания вне правки — 32px кнопки-примеры на `/design`,
  `disabled:opacity-75` у кнопок, ховер `primary solid`, фокус-кольцо 25%.
