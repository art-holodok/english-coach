# 91 · История состояния (архив «До этого»)

Вынесено из `90-state.md` (было > 300 строк): здесь прежние блоки «Обновлён / До этого»,
чтобы «эстафетная палочка» оставалась короткой. Свежие записи — в начале `90-state.md`,
более ранние (2026-12-11 и раньше) — `92-history-earlier.md`, подробный журнал по датам —
`50-risks-and-questions.md`, задачи — `../tasks/done/`.

Читать при раскопках «когда и почему это появилось». Актуальное состояние — только `90-state.md`.

---

> До этого, 2026-12-13 — **продуктивное повторение, экран** (`03_cards_production_review_ui`, D26).
> Третий режим `production` в `composables/useCardsMode.ts` (cookie `cards-mode`, SSR без прыжка);
> `CARDS_MODE_OPTIONS` — один источник подписей для сегмента и витрины `/design`. Переключатель
> режима на `/cards` — сегмент из трёх кнопок-пилюль (`role="group"`, `aria-pressed`, `size="lg"`)
> вместо свитча: два свитча на один взаимоисключающий выбор могли бы включиться вместе — правило
> записано в `DESIGN.md` §5, старый эталон «компактный свитч на `/cards`» убран.
> Ход повторения — `components/cards/ProductionAnswer.vue`: `UTextarea` «Ваше определение своими
> словами» (≤2000, счётчик), `Enter` — «Проверить», `Shift+Enter` — перенос; `ReviewCard` получил
> `contextOnFront` (слово + контекст, оборот скрыт). Разбор: близость **словами**
> (`closenessLabel`: «по смыслу верно» / «частично верно» / «не про то»), `feedback`, ошибки
> строкой «тема · как было → как надо» (подписи — `GET /api/progress/topics`, без справочника — код).
> `CardsRatingButtons` показывает предложение модели предвыбранной кнопкой «Подтвердить: X» и три
> остальные оценки; итог — `POST /api/reviews` с `mode='production'`, `answer` и `llmRating` только
> при расхождении. Лимит: `productionRemaining === 0` → «Продуктивных повторов на сегодня не
> осталось — N из N» и кнопки переключения режима; `429 production_limit` перехватывается отдельно
> (не «ошибка сервера»). Деградация `503`/`llm_unavailable` — алерт «Репетитор сейчас недоступен»,
> текст ответа сохраняется, отправка повторяется. `answer`/`grade` живут на странице и сбрасываются
> при смене карточки; правка текста после проверки даёт подсказку «Ответ изменился» (хвостовые
> пробелы разбор не устаревают).
> e2e: новая `cards-production-ui.spec.ts` (4 кейса на `page.route`-стабах: ответ → разбор →
> подтверждение, переоценка, лимит, деградация; клавиатура поля — в первом), UI-часть
> `cards-srs.spec.ts` приведена к сегменту.
> Доки: `areas/{cards,frontend-structure}.md`, `DESIGN.md` §5, `testing.md`, `context-index.md`,
> `tutor/10-decisions.md` (D26).
> Код: `pages/cards/index.vue`, `components/cards/{ProductionAnswer,RatingButtons,ReviewCard}.vue`,
> `composables/useCardsMode.ts`, `utils/{cards,progress}.ts`, `pages/design.vue`.

> До этого, 2026-12-13 — **продуктивное повторение, бэкенд** (`02_cards_production_grading`, D26).
> Новая ручка `POST /api/reviews/production` (JWT) `{ cardId, answer }` → `200`
> `{ suggestedRating, closeness 0..1, feedback, errors[{ topicCode, excerpt, correction, confidence }] }` —
> только **предложение** модели: в FSRS и `reviews` ничего не пишет (решение за владельцем).
> Контракт с моделью целиком — `apps/backend/src/cards/production.prompt.ts`: промпт «смысл
> важнее формы» (синоним/парафраз → `good`/`easy`, опечатка → не `again`), мягкая Zod-схема
> и пост-обработка (неизвестный `fsrs_rating` → `again`, `closeness` зажимается, `feedback` ≤300,
> ≤3 ошибки, `topicCode` только из `error_topics`, `excerpt` вырезается **из ответа владельца**,
> `correction` ≤200, дубли схлопываются). Модель — `settings.llm.brain`, `temperature: 0`,
> `maxTokens: 400`, `purpose: 'review_production'`; заготовка разбора живёт в памяти 2 ч (≤200 шт.),
> чтобы «проверить» и «поставить оценку» обошлись одним вызовом.
> Право переоценки: `POST /api/reviews` с `mode='production'` пишет итоговую оценку владельца и
> `reviews.llm_rating` (новая nullable-колонка, миграция `1797000000000-AddReviewLlmRating` +
> индекс `(mode, reviewed_at)`), FSRS применяется один раз. Ошибки продукции уходят в
> `error_events` сразу (`DistillService.recordErrors`, `source='review'`, `sourceId`=id оценки),
> фоновый `enqueue` остаётся страховкой — дублей не даёт тот же `excerptHash`. Дневной лимит
> `settings.cards.productionPerDay` (дефолт 5, 0..50, `0` = выключено, битое → дефолт):
> `GET /api/cards/queue` отдаёт `productionPerDay`/`productionRemaining` (одним SQL),
> при исчерпании **обе** ручки — `429 production_limit`. Без модели — `503` с русским текстом,
> узнавание не затронуто.
> e2e: новая спека `cards-production.spec.ts` (9 API-кейсов; 3 модельных требуют фейкового
> провайдера — `e2e/tests/helpers/fake-llm.ts` + `LLM_BASE_URL=http://127.0.0.1:4010/v1`),
> в `cards-srs.spec.ts` — `hideDevOverlay()` (dev-бейдж Nuxt перехватывал клик по «Далее»).
> Доки: `areas/{cards,backend-api-structure,backend-modules,errors,llm,database-entities,database-entities-learning,database-structure,env-vars}.md`,
> `testing.md`, `tutor/{10-decisions,30-ai-and-agents}.md`.
> Код: `cards/{cards.service,cards.controller,cards.module,production.prompt}.ts`, `cards/dto/*`,
> `cards/entities/review.entity.ts`, `errors/distill.service.ts`, `settings/*`, миграция.
> **Экран продукции тогда ещё не был сделан** — его сделала `03_cards_production_review_ui` (см. блок выше).

> До этого, 2026-12-13 — **контраст плейсхолдеров и «два `Esc`» в подсказках тем**
> (`01_placeholders_contrast_and_esc`): плейсхолдеры полей давали 2.63:1 в светлой теме и
> 3.74:1 в тёмной (норма `DESIGN.md` §2 — 4.5:1). Правка — слой роли, а не компонентов: токен
> `--ui-text-dimmed` в `main.css` теперь `slate-600` (светлая, 7.58:1 на панели, ≥ 6.78:1 на
> остальных светлых поверхностях) и `slate-400` (тёмная, 6.79:1 на своём фоне поля, минимум
> 5.52:1 на `surface-row`); на наборах `fill-pine`/`fill-plum` роль поднята до `slate-300`
> (там же, где `--ui-text-muted`). Основной текст и `--ui-text-muted` не тронуты —
> плейсхолдер остался приглушённым. В форме профиля (`ProfileForm.vue`) добавлена `Esc`-ловушка:
> при открытом списке тем `Esc` гасится на поле (`preventDefault` + `stopPropagation`) и
> закрывает только список, панель — вторым нажатием; стрелки/`Enter` не затронуты.
> e2e: `settings.spec.ts` +1 кейс (контраст плейсхолдера в двух темах — палитра команд и пустое
> поле витрины `/design`, через `getComputedStyle(el, '::placeholder')`, плюс контроль, что
> значение поля и `text-muted` остались AA), `chat-sessions-profile.spec.ts` +1 кейс («два `Esc`»);
> итого в спеках 9 и 13 кейсов.
> Доки: `DESIGN.md` §2/§3/§6.1/§8, `areas/frontend-structure.md`, `areas/chat.md`, `testing.md`.
> Код: `apps/frontend/app/assets/css/main.css`, `apps/frontend/app/components/chat/ProfileForm.vue`,
> `e2e/tests/{settings,chat-sessions-profile}.spec.ts`.

> До этого, 2026-12-13 — **на прод выложены все правки 12 декабря, модель общения на проде
> переключена, список моделей почищен**. Выложено по процедуре `70-runbook.md` §8
> (`rsync` + `docker compose up -d --build`, без git на сервере): в проде теперь быстрый уход
> с `429`, кулдаун модели 60 с, чистый каталог, а также настройки (модель общения в «Занятиях»,
> типографика, сводка вида), шапка с названием 16px и форма частых ошибок без обязательного
> примера. В `docker/env` на сервере (копия `env.bak.20261213-090227`) `LLM_MODELS` приведён
> к рабочим моделям: `nvidia/nemotron-3.5-super-vl:free`, `nemotron-3.5-lightning`, `nemotron-3-ultra-550b-a55b`,
> затем gemma запасом; `meta/muse-ember-1.1:free` убран. В `/settings` на проде модель общения
> была `google/gemma-4-31b-it:free` (429 у провайдера) — переключена на
> `nvidia/nemotron-3.5-super-vl:free` (`brain` уже был такой). Живая проверка после выкладки:
> `GET /api/llm/health` — `ok: true` (super-vl 2417 мс, lightning 371 мс, ultra 698 мс; обе gemma — `ok: false`/429),
> реплика в занятии — `model=nvidia/nemotron-3.5-super-vl:free status=ok ms=1368` против 5,4–6,4 с
> до выкладки; домен `/healthz` и `/login` — 200, контейнеры `healthy`, миграции 13/13,
> `ui:check:prod` — 2/2 без ошибок, `design:check:prod` — 0 критичных a11y (18 конфигураций;
> 6 «проблем» — известные замечания витрины `/design` и декоративные круги за экраном).
> Побочно: локальный стенд разработки живёт без ключа OpenRouter (`apps/backend/.env`,
> `OPENROUTER_API_KEY=`), поэтому занятия на нём падают сразу — это конфигурация стенда, не код;
> старый `LLM_MODELS` в этом файле (llama-3.3-70b/gemma-2-9b/qwen-2.5-72b) — все три `404` у провайдера.
> Следующая пачка задач заведена в `tasks/index.md` (этапы 4–6: продуктивное повторение,
> офлайн-повторения, сочинения). Контраст плейсхолдеров и `Esc` в подсказках тем
> (`01_placeholders_contrast_and_esc`) — сделаны, см. блок выше.
