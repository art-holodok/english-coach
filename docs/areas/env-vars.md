# Переменные окружения

Справочник по всем env-переменным проекта. Сюда смотрим, когда нужно понять
«откуда берётся значение» или добавить новую переменную.

Общее правило: **`apps/<service>/.env.local` переопределяет `.env`**, внешнее
окружение (прод-контейнер) переопределяет всё. Прод-значения живут на сервере в
`docker/env` (gitignored, права 600), шаблон — `docker/env.tutor.example`;
compose читает его через `--env-file env`.

> Новую переменную добавляем в три места: `apps/backend/.env` (дефолт для dev),
> `docker/env.tutor.example` (шаблон прода) и таблицу ниже.

## Backend (`apps/backend/.env`)

| Переменная | Дефолт | Описание |
|---|---|---|
| `PORT` | `3001` | Порт API (внутренний, наружу не смотрит) |
| `DB_TYPE` | `sqlite` | `sqlite` или `postgres` (прод — sqlite) |
| `DB_SYNCHRONIZE` | `true` | `true` — схема из сущностей (dev), `false` — миграции (прод) |
| `DB_SQLITE_PATH` | `./data/database.sqlite` | Путь к файлу SQLite (в докере — `/data/tutor.sqlite`) |
| `BOOKS_DIR` | пусто | Куда складывать файлы книг (EPUB/FB2). Пусто = папка `books/` рядом с файлом SQLite (в докере — `/data/books`, тот же том, что и база). Отдельная переменная нужна только чтобы унести файлы книг в другое место — в проде дефолт уже правильный, поэтому в `docker/env` её можно не задавать |
| `UPLOADS_DIR` | пусто | Куда складывать файлы в локальном режиме хранилища (когда S3 не настроен — dev/e2e). Пусто = папка `uploads/` рядом с файлом SQLite, т.е. `apps/backend/data/uploads` (в докере — `/data/uploads`). В проде не нужна: там задан S3 |
| `DB_HOST` / `DB_PORT` / `DB_USERNAME` / `DB_PASSWORD` / `DB_DATABASE` | — | Только для `DB_TYPE=postgres` (опция, в проде не используется) |
| `JWT_SECRET` | `dev-secret-change-me` | **Обязательно менять в проде** |
| `COOKIE_SECURE` | пусто | `true` в проде (HTTPS); в dev включается автоматически как `false` |
| `CORS_ORIGIN` | `http://localhost:3000` | Origin Nuxt, которому разрешены запросы |
| `ADMIN_LOGIN` / `ADMIN_PASSWORD` | `admin` / `admin` | Первый админ, создаётся только на пустой БД |
| `BRAND_TITLE` / `BRAND_SUBTITLE` / `BRAND_FAVICON_URL` | — | Брендинг: заголовок, подзаголовок, favicon (`GET /api/branding`, PWA-манифест) |
| `S3_ENDPOINT` | пусто | S3-совместимое хранилище (модуль `files`; на этапе 1 не используется) |
| `S3_PUBLIC_URL` | = `S3_ENDPOINT` | Публичный адрес для presigned-ссылок |
| `S3_REGION` | `us-east-1` | Регион |
| `S3_BUCKET` | пусто | Бакет |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | пусто | Ключи доступа |
| `S3_KEY_PREFIX` | пусто | Префикс для генерируемых имён |
| `S3_UPLOAD_EXPIRES` / `S3_DOWNLOAD_EXPIRES` | `600` / `86400` | Срок жизни presigned PUT/GET, сек |
| `S3_FORCE_PATH_STYLE` | `true` | `true` для MinIO/самохоста |

**Локальный режим хранилища.** Если хотя бы одно из `S3_ENDPOINT`, `S3_BUCKET`,
`S3_ACCESS_KEY`, `S3_SECRET_KEY` пусто, модуль `files` пишет файлы не в S3, а в
`UPLOADS_DIR` (по умолчанию `apps/backend/data/uploads`, вне git). Так работает
dev/e2e-стенд без MinIO: `POST /api/files`, `GET /api/files/stream|download`,
`DELETE` и `GET /api/files` ведут себя одинаково в обоих режимах, а
`presigned-url`/`presigned-upload` отвечают `501` «Хранилище S3 не настроено».
Как только все четыре значения заданы — снова S3, без перезапуска логики:
режим выбирается один раз при старте (`FileService`, см. `files/s3.config.ts`).
| `OPENROUTER_API_KEY` | пусто | Ключ LLM-провайдера (OpenRouter). Только на сервере: наружу маска, в логи/ответы не попадает |
| `LLM_PROXY_URL` | пусто | HTTP CONNECT-прокси для LLM-трафика — VPN-gateway (D27). Пусто = напрямую (на проде провайдеры ответят 403) |
| `LLM_MODELS` | `nvidia/nemotron-3.5-super-vl:free, ...` | Список моделей через запятую, порядок = приоритет. На проде **задан** (2026-12-11, сверен живой проверкой с `reasoning: { enabled: false }`): `nvidia/nemotron-3.5-super-vl:free` (~0.5–1.3 с), `nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-ultra-550b-a55b:free` (~0.8–2.1 с), затем `google/gemma-4-31b-it:free` и `google/gemma-4-26b-a4b-it:free` (бывают `429 temporarily rate-limited upstream`). `meta/muse-ember-1.1:free` из списка убран: с отключёнными рассуждениями он отвечает `400` «Reasoning is mandatory». Роль — **запасной список**: модель из `settings.llm` (выбор владельца) идёт первой, а этот список — после неё на случай `429`/`5xx`/`404`; без явной модели (health, отладка) — единственный источник. Модели, недавно получившие `429`, шлюз пропускает ~60 с (кулдаун), потом возвращает в перебор. Разрешены только `:free`: платные игнорируются на старте. Пустой список не блокирует чат и дистилляцию — модель приходит из настроек |
| `LLM_DAILY_TOKEN_LIMIT` | `200000` | Дневной лимит токенов (вход + выход) на все вызовы LLM; превышение → `llm_budget_exceeded` без запроса к провайдеру. `0` = без лимита. На проде задан как `200000` (2026-12-11) |
| `LLM_BASE_URL` | `https://openrouter.ai/api/v1` | База OpenAI-совместимого API — для отладки и тестов. e2e карточек направляет backend на **фейковый провайдер в процессе теста** (`http://127.0.0.1:4010/v1`, `e2e/tests/helpers/fake-llm.ts`) — читается только при старте backend, поэтому стенд надо перезапустить (`docs/testing.md` §«Фейковый провайдер (продукция)»). `OPENROUTER_API_KEY` при этом должен быть непустым (фейку он не нужен, но шлюз без него сразу отдаёт `llm_unavailable`) |
| `LLM_DEBUG` | пусто | `true` — писать усечённое тело запроса в `debug`-лог (по умолчанию промпты не логируются) |
| `GROQ_API_KEY` | пусто | Ключ Groq для распознавания речи (голосовой ввод, этап 12.1, D24). Только на сервере: в ответы и логи не попадает (маска `maskSpeechSecret`); пусто → `503` «Распознавание речи не настроено». Локально — в `apps/backend/.env.local`, на проде — в `docker/env` |
| `SPEECH_BASE_URL` | `https://api.groq.com/openai/v1` | База OpenAI-совместимого API для STT (`POST {SPEECH_BASE_URL}/audio/transcriptions`); в e2e — фейковый провайдер `http://127.0.0.1:4011/v1` (`e2e/tests/helpers/fake-speech.ts`), читается только на старте backend |
| `SPEECH_STT_MODEL` | `whisper-large-v3-turbo` | Модель распознавания речи Groq |
| `SPEECH_PROXY_URL` | пусто | HTTP CONNECT-прокси для STT-трафика; пусто → `LLM_PROXY_URL` (D27) |
| `TTS_ENABLED` | пусто (авто) | Озвучка ответов Piper (этап 12.2, D24): `true`/`false`; пусто → включена, если файл модели найден. `false` или нет модели → `503` «Озвучка недоступна» |
| `PIPER_BIN` | `python3 -m piper` | Команда запуска Piper. В e2e — заглушка `e2e/fixtures/fake-piper.sh` (читается на старте backend); на стенде агента — `/srv/projects/.piper/piper.sh` |
| `PIPER_MODEL_PATH` | `./data/tts/en_US-ryan-high.onnx` | Файл голоса Piper (`.onnx`, 120 МБ, CC BY-NC-SA 4.0); конфиг `.onnx.json` лежит рядом (`-c`). В git не кладётся: `apps/backend/data/tts/` в `.gitignore`; скачивается `node scripts/fetch-piper-voice.mjs` |
| `TTS_CACHE_DIR` | `./data/tts` | Каталог кэша синтеза (`<sha256(text + '\n' + speed)>.wav`); на проде `/data/tts` (том данных); в git не кладётся |
| `PIPER_TIMEOUT_MS` | `15000` | Таймаут одного синтеза Piper, мс; превышение → `502 tts_timeout` |

Смысл LLM-переменных (приоритет моделей, журнал `llm_calls`, дневной лимит,
коды ошибок, `/api/llm/health`) — `docs/areas/llm.md`. **Выбранные модели в env
не живут:** «мозг программы» и модель для общения выбираются в `/settings` и
хранятся в БД (`settings.llm`), каталог вариантов — в коде, не в переменных.
Приоритет такой: явная модель из настроек владельца → `LLM_MODELS` из env
(запас по порядку) → `llm_unavailable`. Поэтому список в `docker/env` — не
«выбор», а страховка от `429`/`5xx`/`404` у выбранной модели. Первая модель
списка обязательно должна быть живой и быстрой: именно с неё начинается каждое
сообщение в занятии.

## Frontend (`apps/frontend/.env`)

| Переменная | Дефолт | Описание |
|---|---|---|
| `PORT` | `3000` | Порт dev-сервера (`nuxt dev`); в проде используется `NITRO_PORT` |
| `NUXT_PUBLIC_API_BASE` | `/api` | Клиентский base (запросы идут через прокси Nuxt) |
| `NUXT_API_BASE` | `http://localhost:3001/api` (prod: `http://backend:3001/api`) | Адрес backend для SSR и серверного прокси |

При смене порта backend обновите `NUXT_API_BASE` у frontend, при смене порта
frontend — `CORS_ORIGIN` у backend.

## E2E (`e2e/.env`)

| Переменная | Дефолт | Описание |
|---|---|---|
| `E2E_USE_BROWSER` | `true` | `false` — только API-тесты без браузера |
| `E2E_HEADLESS` | `true` | `true` — Playwright сам запускает Chromium; `false` — подключение по CDP к запущенному Chrome |
| `BROWSER_PORT` | `9222` | Порт remote debugging для CDP |
| `REMOTE_CHROME_HOST` | `localhost` | Хост Chrome для CDP |
| `E2E_BASE_URL` | `http://localhost:3000` | URL приложения |
| `E2E_API_URL` | `http://localhost:3001/api` | URL API |
| `ADMIN_LOGIN` / `ADMIN_PASSWORD` | `admin` / `admin123` | Креды для входа в тестах |
| `E2E_FAKE_LLM_PORT` | `4010` | Порт фейкового LLM-провайдера, который `cards-production.spec.ts` поднимает в процессе теста. Должен совпадать с портом в `LLM_BASE_URL` стенда; занят — фейк берёт свободный, а модельные кейсы честно пропускаются |
| `E2E_FAKE_SPEECH_PORT` | `4011` | Порт фейкового Groq STT-провайдера (`e2e/tests/helpers/fake-speech.ts`, спека `speech.spec.ts`). Должен совпадать с портом в `SPEECH_BASE_URL` стенда; занят — фейк берёт свободный, модельные кейсы честно пропускаются |
| `E2E_FAKE_PIPER_STATE_DIR` | `/tmp/ec-fake-piper` | Каталог состояния заглушки Piper (`e2e/fixtures/fake-piper.sh`, спека `tts.spec.ts`): `mode` (`ok`/`fail`/`slow`), `count`, `last-input`, `last-scale`. Стенд направляется на заглушку через `PIPER_BIN` в `apps/backend/.env.local`; нестандартный каталог нужно задать и процессу бэкенда, и прогону спеки (по умолчанию оба видят `/tmp/ec-fake-piper`) |

Адрес CDP вычисляется: `http://${REMOTE_CHROME_HOST}:${BROWSER_PORT}`.
Подробности запуска тестов — `docs/testing.md`.

## Скрипты проверок (`design-check`)

Необязательные переменные окружения самого скрипта (не сервиса):

| Переменная | Дефолт | Описание |
|---|---|---|
| `DESIGN_CHECK_LOGIN` / `DESIGN_CHECK_PASSWORD` | пусто | Креды для `design-check --auth`. Не заданы — скрипт берёт `ADMIN_LOGIN`/`ADMIN_PASSWORD` из окружения, затем из `apps/backend/.env`, затем из `e2e/.env`. В артефакты попадает только имя источника кредов, пароль не пишется |

Режим `--auth` и порядок источников — `docs/testing.md` §«Авторизованные разделы (`--auth`)».

## Прод (`docker/env` на сервере)

| Переменная | Зачем |
|---|---|
| `DOMAIN` | Домен для Caddy и CORS (`en-coach.duckdns.org`) |
| `DUCKDNS_TOKEN`, `ACME_EMAIL` | Выпуск сертификата Let's Encrypt по DNS-01 |
| `JWT_SECRET`, `ADMIN_LOGIN`, `ADMIN_PASSWORD` | Доступ и первый админ |
| `APP_ENCRYPTION_KEY` | Шифрование чувствительных полей (задел) |
| `BRAND_TITLE`, `BRAND_SUBTITLE` | Название в интерфейсе, PWA и заголовке вкладки |
| `GROQ_API_KEY`, `SPEECH_BASE_URL`, `SPEECH_STT_MODEL`, `SPEECH_PROXY_URL` | Распознавание речи (голосовой ввод, 12.1, D24). `GROQ_API_KEY` — ключ Groq (пока ключ Hermes; отдельный — когда квоты перестанет хватать); `SPEECH_PROXY_URL` пусто → `LLM_PROXY_URL` (D27 — с прод-LXC `api.groq.com` только через VPN-gateway) |
| `TTS_ENABLED` (и при необходимости `PIPER_*`, `TTS_CACHE_DIR`) | Озвучка ответов Piper (12.2, D24): в `docker/env` — `TTS_ENABLED=true`. Движок `piper-tts==1.9.3` и голос `en_US-ryan-high.onnx` ставятся в образ backend при сборке (`Dockerfile.backend`, `scripts/fetch-piper-voice.mjs`); `PIPER_MODEL_PATH` и `TTS_CACHE_DIR=/data/tts` заданы в `compose.tutor.yml`. Секретов в env нет, внешняя сеть для синтеза не нужна; лицензии — `docs/areas/speech.md` |
| `OPENROUTER_API_KEY`, `LLM_PROXY_URL`, `LLM_DAILY_TOKEN_LIMIT`, `LLM_MODELS` | Доступ к LLM через прокси (D27), дневной лимит токенов и запасной список моделей. Ключ живёт только в env — экрана настроек провайдера нет (модель выбирается на `/settings`, список — в коде). Состав `docker/env` на проде (2026-12-11): `LLM_MODELS` — пять free-моделей, рабочие nemotron идут первыми, gemma — запасом; `LLM_DAILY_TOKEN_LIMIT=200000` |
| `BOOKS_DIR` | **Не требуется:** пусто → `/data/books` в том же томе `./volumes/data:/data`, что и SQLite (бэкап и переезд — одной папкой). Задавать, только если файлы книг надо вынести из этого тома |

Список и значения на сервере: `ssh tutor 'sudo cat /srv/tutor/docker/env'`
(файл намеренно не в git).
