# 20 · Архитектура

## Топология

```
┌──────────── Proxmox host (домашняя лаба) ────────────┐
│  ┌──── LXC "tutor" (unprivileged, ~4 ГБ) ─────────┐  │
│  │  zerotier-one (tun passthrough)                 │  │
│  │                                                 │  │
│  │  docker compose                                 │  │
│  │  ├─ caddy       :443   HTTPS, reverse proxy     │  │
│  │  ├─ frontend    (Nuxt PWA)        app-net       │  │
│  │  ├─ backend     (NestJS+SQLite)   app-net,      │  │
│  │  │                                 agent-net    │  │
│  │  └─ pi-worker   (LLM-jobs)        agent-net     │  │
│  │                                                 │  │
│  │  volumes:                                       │  │
│  │   /srv/tutor/data      SQLite, файлы            │  │
│  │   /srv/tutor/agent     .pi/, workspace/, out/   │  │
│  │   /srv/tutor/backups   дампы БД                 │  │
│  └─────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────┘
   Mac (браузер) / Android (PWA) ── LAN / ZeroTier ──► :443
```

- `app-net`: caddy, frontend, backend. `agent-net`: только backend ↔ pi-worker (D8).
- pi-worker: нет БД, нет docker-сокета, `no-new-privileges`, таймауты, egress только к LLM.
- **Никто** из контейнеров не монтирует `/var/run/docker.sock` (в т.ч. caddy — см. D19).
- Бэкап-скрипт (`sqlite3 .backup`) пишется на этапе 1 — до появления первых реальных данных.
- Фактическое развёртывание отличается от схемы только сегментом: контейнер стоит в `192.168.9.0/24` (сегмент агента), а не в домашней лабе — подробности и параметры в `70-runbook.md` §0.1.

## Что лежит в репозитории (этап 1)

| Файл | Назначение |
|---|---|
| `docker/compose.tutor.yml` | caddy + frontend + backend (SQLite); лимиты RAM; `pi-worker` закомментирован до этапа 6; без `docker.sock` |
| `docker/caddy/{Dockerfile,Caddyfile}` | Caddy 2 + `caddy-dns/duckdns`, DNS-01, `/healthz`, стриминг, логи, `no-cache` для `sw.js`/манифеста |
| `docker/env.tutor.example` | шаблон секретов (`DOMAIN`, `DUCKDNS_TOKEN`, `ACME_EMAIL`, `JWT_SECRET`, `APP_ENCRYPTION_KEY`, `OPENROUTER_API_KEY`, `LLM_PROXY_URL`) |
| `docker/Dockerfile.backend`, `Dockerfile.frontend` | образы сервисов; backend собирается с SQLite-драйвером |
| `scripts/backup-sqlite.sh` | `.backup` + `integrity_check` + gzip + ротация 14 дней |
| `scripts/{ui-check,design-check}.mjs` | проверки страниц и a11y (см. `../testing.md`) |
| `docs/tutor/70-runbook.md` | проверка LXC, DuckDNS, первый запуск, приёмка, траблшутинг |

## HTTPS и сертификаты (D19)

```
Бесплатный домен (DuckDNS)         ── A-запись ──► ZeroTier-IP LXC
                                            (наружу ничего не публикуется)

Let's Encrypt ◄─ проверяет TXT _acme-challenge в DNS (DNS-01) ◄─ caddy
                     (сервер при этом закрыт, доступен только в ZT-сети)
```

```yaml
# эскиз: caddy с DNS-плагином
services:
  caddy:
    build: ./docker/caddy          # FROM caddy:2-builder + xcaddy build --with github.com/caddy-dns/duckdns
    ports: ["443:443", "80:80"]    # 80 — только для редиректа внутри LAN/ZT
    environment:
      DOMAIN: ${DOMAIN}
      DUCKDNS_TOKEN: ${DUCKDNS_TOKEN}
    volumes: ["caddy-data:/data", "caddy-config:/config"]
    networks: [app-net]
    mem_limit: 128m
```

```caddyfile
{$DOMAIN} {
  tls {
    dns duckdns {
      api_token {env.DUCKDNS_TOKEN}
    }
  }
  handle /api/* {
    reverse_proxy backend:3001
  }
  reverse_proxy frontend:3000
}
```

Почему не `nginx-proxy` + `acme-companion` (как в `school_angara_website`): HTTP-01 требует публичного :80, а `nginx-proxy` монтирует docker-сокет (см. D19).
Фактический конфиг (`docker/caddy/Caddyfile`) ещё проще: `handle /api/*` не нужен — весь трафик идёт в Nuxt, а `/api/**` проксирует уже Nitro (`NUXT_API_BASE`).
Результат для устройств: сертификат публичный → на Mac и Android **ничего не устанавливается**, PWA ставится штатно.

## Модули бэкенда

```
apps/backend/src/
├── auth/            # из шаблона: один пользователь, защита от чужих в ZT-сети
├── profile/        # learner_profile, уровень по навыкам, цели, методика
├── errors/         # error_topics (справочник) + error_events (журнал) + агрегаты прогресса (D29)
├── sessions/       # занятия: chat / essay / speaking-text; messages, итоги
├── lexemes/        # первичные объекты: чанк + исходный контекст + источник
├── cards/          # FSRS: производные карточки, due, перегенерация, режимы повторения
├── exercises/      # типы-рецепты (data-driven), попытки, результаты
├── planner/        # план занятий, streak, счётчик открытий приложения
├── agent/          # мост к pi-worker: job → валидация Zod → предпросмотр → применение
├── backup/         # ручной триггер + статус
└── common/         # uuid, idempotency, ошибки, пагинация
```

Фронтенд: `pages/` по разделам, компоненты — Nuxt UI v4 (D28) + токены и роли из `DESIGN.md`, оболочка с Cmd+K, рендереры примитивов упражнений в `components/exercises/`.

## Модель данных (эскиз)

Принцип D20: **lexemes первичны, cards — производные и перегенерируемые, reviews привязаны к lexemes.**

| Таблица | Ключевые поля | Примечание |
|---|---|---|
| `learner_profile` | level, level_history_json, level_signals_json, goals_json, method_json | одна строка; уровень вычисляется по свидетельствам с гистерезисом (D29) |
| `sessions` | id, kind (chat/essay/speaking), title, summary_json, occurred_at | занятие целиком |
| `session_messages` | id, session_id, role, content, tokens_in/out | история чата |
| `lexemes` | id, text, context, source (session_id / manual), status, created_at | **первичный объект** (D20) |
| `cards` | id, lexeme_id, deck, front, back, srs_json, due_at, state | производная; методика генерации версионируется |
| `reviews` | id, lexeme_id, mode (`self`/`choice`/`production`), rating, llm_rating, reviewed_at, elapsed_days | привязка к lexeme → переживает перегенерацию; `llm_rating` — предложение модели, `rating` — итог владельца (D26) |
| `essays` | id, topic, topic_source (llm/manual), text, word_count, status (draft/submitted/reviewed/failed), distill_job_id, hint, target_words, feedback | сочинение: текст — данные владельца; разбор — события `error_events` (`source='essay'`), `status` — кэш задачи; `feedback` — общий отзыв модели (`docs/areas/essays.md`) |
| `error_topics` | code, label_ru, weight, drill_recipe_json | **справочник-данные**; закрытый список тем (D29) |
| `error_events` | id, topic, excerpt, correction, confidence, source, source_id, created_at | append-only журнал ошибок; источник — chat / review / essay / drill (D29) |
| `progress_snapshots` | period_start, level_json, errors_json | недельные агрегаты: частота на 100 слов, тренд, уровень по навыкам (D29) |
| `distill_jobs` | source, source_id, status, attempts, last_error, word_count, text | «очередь без брокера»: фоновый разбор ошибок, идемпотентен по `(source, source_id)` (D29) |
| `exercise_types` | id, name, recipe_json, prompt_template, renderer_key | data-driven (D22) |
| `exercise_attempts` | id, type_id, session_id, input_json, result_json | |
| `planner_items` | id, kind, due_at, done_at, note | план занятий |
| `app_opens` | id, occurred_at | счётчик для метрики D25 |
| `agent_jobs` | id, kind, input_json, status, result_json | очередь pi-worker |
| `ai_providers` | id, kind, base_url, key_encrypted, model_default | ключи AES-GCM |
| `settings` | key, value_json | |

Правила (унаследовано из D11):
- `id` — TEXT UUID от клиента; `Idempotency-Key` на создающих ручках;
- `occurred_at` (клиент) + `created_at` (сервер) — всегда;
- деньги здесь нет, но `amount`-паттерн «простое неизменяемое значение» применяется к `rating` и `elapsed_days`;
- удаления мягкие (`deleted_at`).

## Дисциплина API

| Правило | Зачем |
|---|---|
| POST создаёт, PATCH меняет, DELETE мягко удаляет | предсказуемость |
| UUID от клиента + Idempotency-Key | повторная отправка outbox не даёт дублей |
| Единый формат ошибок `{ code, message, details }` | фронт не парсит тексты |
| Zod/DTO на границе | LLM и агент не могут записать мусор |
| Все LLM-вызовы только с сервера | ключи не попадают в браузер |

## Офлайн-механика повторений (D23)

Функционально (для владельца — см. `60-owner-guide.md`):
телефон носит с собой «копию экрана повторения + сегодняшнюю порцию карточек» и «черновик ответов»; при появлении сети черновик отправляется сам.

Технически:

```
Онлайн, фоново:
  GET /api/cards/due-snapshot   → до N карточек с lexeme_id, front, back
  → service worker кладёт в IndexedDB; экран повторения доступен офлайн
  (в снимок попадают только recognition-карточки — продукция требует грейдера онлайн, D26)

Оффлайн:
  каждая оценка → outbox (IndexedDB): { lexeme_id, rating, occurred_at, uuid }

Снова онлайн (следующее открытие):
  POST /api/reviews/batch  (весь outbox, идемпотентно)
  → backend применяет FSRS к lexemes, возвращает новый due-snapshot
```

Почему дёшево: оценки append-only (нельзя отредактировать → нет конфликтов), объём — килобайты, идемпотентность из D11. **Не делаем:** офлайн-занятия, офлайн-сочинения, офлайн-редактирование lexemes, офлайн-продукцию («дай определение своими словами» — нужен серверный грейдер) — всё это требует нейронки на сервере.

## Потоки

**Занятие → карточки (закрывает P1)**
```
Сессия чата с репетитором (профиль D21 инжектится в промпт)
→ по итогам: LLM извлекает новые чанки → список-предложение
→ предпросмотр в UI → подтверждение → lexemes созданы
→ карточки сгенерированы из lexemes автоматически → в due-очередь
```

**Смена методики → перегенерация (закрывает P2)**
```
POST /api/agent/jobs { kind: "regenerate_cards", input: { deck, new_recipe } }
→ pi-worker строит новые front/back из lexemes
→ Zod-валидация → предпросмотр → подтверждение → cards пересозданы,
  reviews сохранены (привязаны к lexemes)
```

**Продуктивное повторение (закрывает P6)**
```
Онлайн-only (нужен грейдер). Реализовано 2026-12-13 (только бэкенд, D26) —
подробности и точные формы — `docs/areas/cards.md`.
Frontend → POST /api/reviews/production { cardId, answer }
  → backend: LLM-оценка ПО СМЫСЛУ (синоним/парафраз = правильно, опечатка — фиксируется, не заваливает)
  → Zod: { fsrs_rating, closeness 0..1, errors[], feedback }
  → 200 { suggestedRating, closeness, feedback, errors } → экран «проверить»
Frontend → POST /api/reviews { cardId, rating (итог владельца), mode: 'production', answer, llmRating? }
  → FSRS применяется один раз; ошибки письма → error_events → прогресс (D29)
```

**Новый тип упражнения (закрывает P4)**
```
Сессия с агентом разработки (pi) вне приложения:
«прочитай docs/tutor/, добавь тип упражнения X по описанию методики»
→ правка: exercise_types (recipe_json + prompt_template) или
  новый примитив-рендерер (редко)
→ деплой агентом → тип доступен репетитору
```

## Не-цели архитектуры

- Мультитенантность, роли, приглашения.
- Плагинная система и маркетплейс (расширяемость — через агента и доки-контекст).
- Полный офлайн / local-first.
- Реальное время, совместный доступ.
- Микросервисы, очереди, Kubernetes.
- Голос в v1 (D24).
