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
├── profile/        # learner_profile, история уровня, цели, методика
├── sessions/       # занятия: chat / essay / speaking-text; messages, итоги
├── lexemes/        # первичные объекты: чанк + исходный контекст + источник
├── cards/          # FSRS: производные карточки, due, перегенерация, режимы повторения
├── exercises/      # типы-рецепты (data-driven), попытки, результаты
├── planner/        # план занятий, streak, счётчик открытий приложения
├── agent/          # мост к pi-worker: job → валидация Zod → предпросмотр → применение
├── backup/         # ручной триггер + статус
└── common/         # uuid, idempotency, ошибки, пагинация
```

Фронтенд: `pages/` по разделам, `components/ui/` (shadcn-vue), оболочка с Cmd+K, рендереры примитивов упражнений в `components/exercises/`.

## Модель данных (эскиз)

Принцип D20: **lexemes первичны, cards — производные и перегенерируемые, reviews привязаны к lexemes.**

| Таблица | Ключевые поля | Примечание |
|---|---|---|
| `learner_profile` | level, level_history_json, goals_json, method_json | одна строка; дистилляция после каждой сессии |
| `sessions` | id, kind (chat/essay/speaking), title, summary_json, occurred_at | занятие целиком |
| `session_messages` | id, session_id, role, content, tokens_in/out | история чата |
| `lexemes` | id, text, context, source (session_id / manual), status, created_at | **первичный объект** (D20) |
| `cards` | id, lexeme_id, deck, front, back, srs_json, due_at, state | производная; методика генерации версионируется |
| `reviews` | id, lexeme_id, mode (recognition/production), rating, reviewed_at, elapsed_days, grade_json | привязка к lexeme → переживает перегенерацию; grade_json — разбор LLM (D26) |
| `essays` | id, topic, text, review_json | сочинение + разбор |
| `essay_errors` | id, essay_id, kind, excerpt, correction_json | ошибки → в профиль |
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
Онлайн-only (нужен грейдер).
Frontend → POST /api/reviews/production { lexeme_id, answer, uuid }
  → backend: LLM-оценка ПО СМЫСЛУ (синоним/парафраз = правильно, опечатка — фиксируется, не заваливает)
  → Zod: { fsrs_rating, closeness, errors[], feedback }
  → rating применяется к FSRS (lexeme); ошибки письма → learner_profile.errors
  → 200 { feedback, closeness, errors } → экран «почти! + короткий разбор»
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
