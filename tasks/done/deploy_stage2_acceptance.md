Выкладка на LXC всего, что накопилось после последнего деплоя (карточки, LLM-шлюз, занятия,
ошибки/прогресс, профили вида, настройки), и живая приёмка этапа 2 на реальном провайдере —
пункты 1–4 «Следующего шага» из `docs/tutor/90-state.md`.

---

## Контекст (анализ стенда)

Проверено по SSH (`tutor:/srv/tutor`) 2026-12-11:

- Контейнеры `english-tutor-backend-1`, `english-tutor-frontend-1`, `english-tutor-caddy-1` подняты
  8–9 дней, все `healthy`.
- В `/data/tutor.sqlite` применены только `InitSchema`, `AddFileEntity`, `AddAppOpens` —
  миграции карточек (`AddCards`, `AddLexemeManualSource`), LLM (`AddLlmCalls`), занятий
  (`AddChatSessionsProfile`), ошибок (`AddErrorTracking`), отработок (`AddDrillAttempts`),
  профилей вида (`AddThemeProfiles`) и настроек **не накатаны**; применятся сами при старте
  backend (`migrationsRun: true`, `DB_SYNCHRONIZE=false`).
- `docker/env`: `OPENROUTER_API_KEY` и `LLM_PROXY_URL` заданы; `LLM_MODELS` и
  `LLM_DAILY_TOKEN_LIMIT` **отсутствуют** — без списка моделей шлюз отвечает
  `Не задан список моделей` (`apps/backend/src/llm/llm.client.ts:342`). `UPLOADS_DIR`/`S3_*` не
  заданы — фото профилей вида лягут в локальное хранилище в том же томе, что SQLite (входит в бэкап).
- Процедура выкладки — `docs/tutor/70-runbook.md` §8: с машины разработчика
  `rsync -az --delete … tutor:/srv/tutor/` (исключения: `.git`, `node_modules`, `docker/env`,
  `docker/volumes`, `logs`, `screenshots`, `test-results`, `playwright-report`, `.nuxt`,
  `.output`, `dist`) и затем
  `ssh tutor 'cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml up -d --build'`.
- Проверки после выкладки (§8): `curl -sS --noproxy '*' https://en-coach.duckdns.org/healthz`,
  `npm run ui:check:prod`, `npm run design:check:prod`.

Решения владельца (2026-12-11): приёмка идёт сразу целиком; в `LLM_MODELS` писать тот же список
бесплатных моделей, что в каталоге настроек (он послужит запасным, пока выбор модели живёт в UI).

## Acceptance criteria

- В `docker/env` добавлены `LLM_MODELS` (free-модели каталога, порядок = приоритет) и
  `LLM_DAILY_TOKEN_LIMIT`; `OPENROUTER_API_KEY`, `LLM_PROXY_URL`, `UPLOADS_DIR` не сломаны.
- Код выложен rsync'ом, образы пересобраны, все три контейнера `healthy`; `docker/env` и
  `docker/volumes` **не перетёрты** (секреты и SQLite на месте).
- В `migrations` появились все ожидаемые записи (карточки, лексика, LLM, занятия, ошибки,
  отработки, профили вида, настройки); ошибок наката в `docker compose logs backend` нет.
- `https://en-coach.duckdns.org/healthz` → `ok`; `ui:check:prod` и `design:check:prod` — без
  критичных замечаний.
- `GET /api/llm/health` (под JWT) отвечает `ok: true` и показывает реальную модель из списка.
- Живая приёмка занятий: новое занятие → первый токен < 2 с → ответ остаётся в истории → в новом
  чате на «what's my level?» репетитор называет B1 и упоминает прошлую ошибку; ключа шлюза в
  браузере нет (нет `OPENROUTER_API_KEY` в исходниках/ответах).
- Живая приёмка ошибок: фраза с ошибкой в артикле → `distill_jobs` в `done`,
  `GET /api/progress/errors` показывает событие `articles` с `excerpt`/`correction`; три раза в
  разных сообщениях → тема в `focus`; `grep -rn "excerpt" logs/backend.log` ничего не находит.
- Живая приёмка прогресса/отработок: `/progress` показывает частоту и примеры, тема в фокусе →
  «Отработать 5 минут» → 4 из 5 → тема «улучшается», карточка на «Дашборде» исчезает до завтра.
- После приёмки `docs/tutor/90-state.md` обновлён (состояние, следующий шаг), `50-risks-and-questions.md`
  дополнен записью журнала; файл задачи перенесён в `tasks/done/`.

## Подсказки по реализации

- Деплой — инфраструктурная операция основного агента (`agents.md`: ssh/деплой/env/рестарты),
  не субагента-исполнителя; субагентам стенд не давать.
- `LLM_MODELS` — те же 5 id из каталога задачи `settings_page_llm_model`
  (`nvidia/nemotron-3.5-super-vl:free`, `google/gemma-4-31b-it:free`, `meta/muse-ember-1.1:free`,
  `nvidia/nemotron-3-ultra-550b-a55b:free`, `google/gemma-4-26b-a4b-it:free`); значения в
  `docker/env` дописывать **на сервере** (файл не переносится rsync'ом), без вывода в чат.
- Если модель из списка уже снята провайдером (404), заменить на живую из того же каталога —
  проверка списка: `curl` через прокси к `https://openrouter.ai/api/v1/models` (см. D27).
- Сборка frontend тянет словарь с github.com (`scripts/fetch-dict.mjs`), LXC ~4 ГБ RAM: если
  сборка падает по памяти — собрать с `--max-old-space-size` или на Mac (R4).
- Визуальные эталоны после выкладки не пересоздавать: они проверяются локально, эталонов в
  задаче не меняем.

## Проверка

- `ssh tutor 'cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml ps'` —
  все `healthy`.
- `sqlite3 /data/tutor.sqlite 'select name from migrations;'` внутри backend — все ожидаемые.
- `curl -sS --noproxy '*' https://en-coach.duckdns.org/healthz`; `npm run ui:check:prod`;
  `npm run design:check:prod`.
- Живые сценарии — вручную владельцем в браузере (Mac и телефон), по списку из Acceptance.

---

## Реализация (batch, 2026-12-11)

- **Что сделано**: выложены на LXC (`tutor:/srv/tutor`) три задачи этапа 2 — настройки с выбором моделей LLM, извлечение лексики из занятия, перевод предложения/абзаца в читалке; в `docker/env` на сервере дописаны `LLM_MODELS` (5 free-моделей каталога, порядок = приоритет) и `LLM_DAILY_TOKEN_LIMIT=200000` (бэкап `env.bak.20261211-183422`, права 600 сохранены); `rsync` с исключениями `docker/env`, `docker/volumes`, артефактов сборки, затем `compose up -d --build` (пересобраны backend и frontend).
- **Стенд после выкладки**: три контейнера `healthy`; применены все миграции (13, включая `AddCards`, `AddLlmCalls`, `AddChatSessionsProfile`, `AddErrorTracking`, `AddDrillAttempts`, `AddThemeProfiles`, `AddTranslations`), ошибок наката в логах нет; `healthz` → `ok`; `ui:check:prod` — 2 страницы 200 без ошибок консоли; `design:check:prod` — 18 конфигураций, 0 критичных a11y и 0 ошибок консоли (замечания только на витрине `/design` и на ссылке логина — существующее, не новые экраны).
- **Живая приёмка на провайдере**: `GET /api/llm/health` → `ok: true`, модель `nvidia/nemotron-3.5-super-vl:free` живая (1.3 с), бюджет 10 915 / 200 000 токенов; перевод — 5.0 с свежий, повтор 77 мс `cached: true` (кэш в `translations`); чат — ответ потоком, `done` с токенами; `POST /api/sessions/:id/lexeme-candidates` — 200, 6 кандидатов с реальными предложениями из диалога; разбор ошибок — `distill_jobs` в `done`, 8 событий с `excerpt`/`correction` (`a orange → an orange`, `a honest team → an honest team`), тема `articles` ушла в фокус после трёх сообщений; `/api/drills/today` → `drilledToday: true` после попытки; `/api/progress` отдаёт темы с частотой и трендом. В логах бэкенда `excerpt` нет, ключа провайдера нет ни в логах, ни в образе фронтенда.
- **Найдено и исправлено на приёмке** (коммит `bf95036`, пересобран только backend): бесплатные модели каталога «думающие» — при малом `max_tokens` весь лимит уходил в reasoning и `content` приходил пустым (перевод и дистилляция падали), а провайдер отдавал 429 «rate-limited upstream» на gemma. В шлюз добавлены `reasoning: { enabled: false }` и перебор `[явная модель из настроек, ...LLM_MODELS]` при 429/5xx/404 с `warn` в лог. После пересборки чат, перевод и разбор работают.
- **Файлы**: `docker/env` (на сервере), код — коммиты `1999f3f`, `0e74032`, `3f570b4`, `bf95036`.
- **Docs**: обновлены `docs/tutor/{90-state,50-risks-and-questions,70-runbook}.md` (R20 rate limit, R21 reasoning), `docs/areas/{llm,env-vars}.md`, `docs/context-index.md`.
- **Проверка**: `healthz`, `ui:check:prod`, `design:check:prod`, API-сценарии приёмки (см. выше), живые сценарии в браузере — за владельцем (Mac и телефон).
- **Остаточное**: free-модели периодически отдают 429 — шлюз переходит на следующую модель из списка; `LLM_MODELS` — запасной список, приоритет у выбора в `/settings`.
