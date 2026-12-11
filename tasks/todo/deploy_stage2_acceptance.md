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
