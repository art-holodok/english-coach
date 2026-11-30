# 20 · Архитектура

## Слои

```
┌─────────────────────────────────────────────────────────────┐
│ 4. Композиция: разделы → дашборды → виджеты                 │
│    (пользователь собирает приложение под себя)              │
├─────────────────────────────────────────────────────────────┤
│ 3. Модули: Заметки │ Финансы │ Карточки │ AI-чат │ Агент    │
│    (в v1 — фиксированная структура, не конструктор)         │
├─────────────────────────────────────────────────────────────┤
│ 2. Примитивы: vault-индекс │ файлы │ поиск │ настройки      │
├─────────────────────────────────────────────────────────────┤
│ 1. Ядро: auth │ конфиг │ логи │ бэкапы                      │
└─────────────────────────────────────────────────────────────┘
```

Правило: **модуль имеет право на свою таблицу**, если семантика важна (деньги, интервалы повторений). Общие «коллекции» — только когда появится третий кейс.

## Топология

```
┌──────────────── Proxmox host (домашняя лаба) ────────────────┐
│                                                              │
│  ┌──── LXC "lifespace" (unprivileged, 2 vCPU / 4 ГБ) ─────┐  │
│  │  zerotier-one (tun passthrough)                        │  │
│  │                                                        │  │
│  │  docker compose                                        │  │
│  │  ├─ frontend  (Nuxt SSR)   :3000   app-net             │  │
│  │  ├─ backend   (Nest)       :3001   app-net, agent-net  │  │
│  │  ├─ syncthing              :8384   app-net             │  │
│  │  ├─ silverbullet (опц.)    :3002   app-net             │  │
│  │  └─ pi-worker              :3010   agent-net           │  │
│  │                                                        │  │
│  │  volumes:                                              │  │
│  │   /srv/lifespace/data     SQLite, файлы, логи          │  │
│  │   /srv/lifespace/vault    markdown, источник правды    │  │
│  │   /srv/lifespace/agent    .pi/, workspace/, out/       │  │
│  │   /srv/lifespace/backups  дампы (вне Syncthing!)       │  │
│  └────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘

Mac (Obsidian, браузер) ─┐
Android (браузер,        ├─ LAN  /  ZeroTier
         Obsidian mobile)─┘
```

### Docker-сети

| Сеть | Кто внутри | Зачем |
|---|---|---|
| `app-net` | frontend, backend, syncthing, silverbullet | обычный трафик приложения |
| `agent-net` | backend, pi-worker | агент видит только backend |

pi-worker **не** подключён к `app-net`, не имеет docker-сокета и монтирует vault **только на чтение**.

## Скелет docker-compose (эскиз, не финал)

```yaml
services:
  frontend:
    build: { context: ., dockerfile: docker/Dockerfile.frontend }
    environment:
      NUXT_API_BASE: http://backend:3001/api
    ports: ["3000:3000"]
    networks: [app-net]
    mem_limit: 512m

  backend:
    build: { context: ., dockerfile: docker/Dockerfile.backend }
    environment:
      DB_TYPE: sqlite
      DB_SQLITE_PATH: /data/lifespace.sqlite
      VAULT_PATH: /vault
      AGENT_URL: http://pi-worker:3010
    volumes:
      - ./volumes/data:/data
      - ./volumes/vault:/vault
    networks: [app-net, agent-net]
    mem_limit: 512m
    restart: unless-stopped

  syncthing:
    image: syncthing/syncthing:latest
    volumes:
      - ./volumes/vault:/vault
      - ./volumes/syncthing:/var/syncthing
    ports: ["8384:8384"]
    networks: [app-net]
    mem_limit: 256m

  pi-worker:
    build: ./agent/worker
    volumes:
      - ./volumes/agent:/workspace        # rw
      - ./volumes/vault:/vault:ro         # только чтение
    networks: [agent-net]
    mem_limit: 768m
    security_opt: ["no-new-privileges:true"]
```

Redis/BullMQ появится только когда понадобятся фоновые задачи (генерация карточек пачками, эмбеддинги).

## Структура кода (план)

```
apps/backend/src/
├── auth/            # из шаблона, не трогаем
├── users/           # из шаблона, не трогаем
├── settings/        # настройки воркспейса, провайдеры ИИ (ключи шифруются)
├── notes/           # vault: индекс, парсинг frontmatter, capture, поиск, backlinks
├── finance/         # accounts, categories, transactions, отчёты
├── cards/           # decks, cards, reviews (FSRS), экспорт
├── ai/              # провайдеры, ассистенты, чаты, usage
├── agent/           # мост к pi-worker: постановка job, приём результата, валидация
├── backup/          # ручной триггер + статус
└── common/          # uuid, idempotency, ошибки, пагинация

apps/frontend/
├── components/ui/           # shadcn-vue (исходники, можно править)
├── components/app/          # оболочка: rail, sidebar, topbar, command palette
├── layouts/app.vue
├── pages/                   # index, notes/**, finance/**, cards/**, chat/**, settings/**
├── widgets/
│   ├── registry.ts          # defineWidget + реестр
│   ├── WidgetHost.vue       # lazy + Suspense + error boundary + настройки из Zod
│   └── finance/, notes/, cards/, ai/
└── composables/             # useApi (из шаблона), useOutbox (позже)
```

## Контракт виджета

Сердце расширяемости. Новый виджет = один файл + Zod-схема; форма настроек генерируется автоматически.

```ts
// apps/frontend/widgets/finance/balance.ts
export default defineWidget({
  type: 'finance.balance',
  title: 'Баланс',
  category: 'finance',
  icon: 'wallet',
  defaultSize: { w: 3, h: 2 },          // сетка 12 колонок
  config: z.object({
    accounts: z.array(z.string()).default([]),
    currency: z.string().default('RUB'),
    period: z.enum(['month', 'quarter', 'year']).default('month'),
  }),
  component: () => import('./BalanceWidget.vue'),
})
```

`WidgetHost` обеспечивает:
- ленивую загрузку и скелетон;
- error boundary — упавший виджет не ломает дашборд;
- панель настроек, собранную из Zod-схемы (shadcn-поля);
- сохранение конфига в `widget_instances.config` (JSON).

**Зачем:** агент (pi) может добавить виджет, не понимая весь проект. Это и есть механизм расширяемости без плагинной системы.

## Модель данных (эскиз, SQLite)

| Таблица | Поля (ключевые) | Примечание |
|---|---|---|
| `users` | id, login, password_hash, role | из шаблона |
| `settings` | key, value_json | настройки приложения (одна строка владельца) |
| `ai_providers` | id, kind, base_url, key_encrypted, model_default | ключ шифруется AES-GCM, наружу — маска |
| `ai_assistants` | id, name, system_prompt, tools_json, model, temperature | «English tutor» и др. |
| `ai_threads` | id, assistant_id, title, created_at | |
| `ai_messages` | id, thread_id, role, content, tokens_in/out, cost_usd | история + расходы |
| `notes_index` | path, title, mtime, hash, frontmatter_json | производное от vault, восстановимо |
| `notes_fts` | FTS5(path, title, body) | полнотекстовый поиск |
| `note_tags` | path, tag | из frontmatter |
| `accounts` | id, name, currency, kind | финансы |
| `categories` | id, name, kind (income/expense), parent_id | |
| `transactions` | id, account_id, category_id, amount_minor INTEGER, currency, occurred_at, created_at, comment, client_uuid | **деньги — целые минорные единицы** |
| `decks` | id, name, source | карточки |
| `cards` | id, deck_id, front, back, tags_json, srs_json, due_at | `srs_json` — состояние FSRS |
| `reviews` | id, card_id, rating, reviewed_at, elapsed_days | история для адаптации |
| `agent_jobs` | id, kind, input_json, status, result_json, artifacts_json, created_at, finished_at | задания pi-worker |
| `activity_log` | id, entity, entity_id, action, before_json, after_json, created_at | для undo действий агента |
| `files` | id, path, mime, size, sha256 | локальный диск вместо S3 (🟡 подтвердить) |

Правила:
- `id` — `TEXT` UUID, генерируется клиентом.
- Удаления — мягкие (`deleted_at`), чтобы не терять историю и не воскрешать данные.
- `notes_index` — **восстановимый** кэш: его можно удалить и переиндексировать. Источник правды — файлы.

## Дисциплина API

| Правило | Зачем |
|---|---|
| `POST` создаёт, `PATCH` меняет, `DELETE` мягко удаляет | предсказуемость |
| `Idempotency-Key` на всех создающих ручках | повтор из очереди не даёт дубль |
| UUID от клиента | офлайн-очередь станет почти бесплатной |
| `occurred_at` + `created_at` | «когда случилось» ≠ «когда записали» |
| Ошибки — единый формат `{ code, message, details }` | фронт не парсит тексты |
| Валидация Zod/DTO на границе | ИИ и агент не могут записать мусор |
| Деньги — только `amount_minor: int` | никаких float |

## Потоки (примеры)

**Quick capture заметки**
```
Frontend → POST /api/notes/capture { text, uuid }
  → backend создаёт /vault/Inbox/2026-11-23T12-33-05_<uuid8>.md
  → (async) переиндексация файла → notes_index + notes_fts
  → ответ 201 { path, url: "obsidian://open?vault=...&file=..." }
```
Уникальное имя файла = конфликтов Syncthing не бывает по построению.

**Репетитор генерирует карточки**
```
Frontend → POST /api/agent/jobs { kind: "generate_cards", input: {...} }
  → backend пишет agent_jobs(status=queued)
  → POST pi-worker /jobs  (agent-net)
  → pi читает /vault (ro), генерит карточки, пишет out/*.json
  → backend валидирует Zod, показывает предпросмотр
  → пользователь подтверждает → POST /api/cards/bulk → запись в БД
```
Агент никогда не пишет в БД напрямую.

## Не-цели архитектуры

- Мультитенантность, роли, приглашения.
- Реальное время / совместное редактирование (WebSocket, CRDT).
- Плагинная система и маркетплейс.
- Микросервисы, очередь на старте, Kubernetes.
- SSR-ради-SSR: SSR нужен для быстрой первой отрисовки, а не как религия.
