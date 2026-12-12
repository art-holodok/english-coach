После отправки сообщения в занятии приходит ошибка `llm_unavailable`; ответ приходит только после долгой паузы.
Нужно сделать так, чтобы занятия не упирались в перегруженную модель: рабочий дефолт, быстрый переход на резервную
модель и «остывание» модели после 429. Заодно убрать из каталога модели, которые не работают с нашим шлюзом.

---

## Контекст (анализ кода и живой проверки 2026-12-11)

**Что происходит на проде.** В логах `english-tutor-backend-1` каждое сообщение начинается с
`google/gemma-4-31b-it:free` (это `settings.llm.chat`, он же `DEFAULT_CHAT_MODEL`):

```
LLM: llm_unavailable (HTTP 429) — повтор 1/3
LLM: llm_unavailable (HTTP 429) — повтор 2/3
LLM: llm_unavailable (HTTP 429) — повтор 3/3
LLM: модель google/gemma-4-31b-it:free не открыла стрим (llm_unavailable):
     ... "google/gemma-4-31b-it:free is temporarily rate-limited upstream"
LLM chat: model=nvidia/nemotron-3.5-super-vl:free status=ok ... ms=5389
```

То есть ответ в итоге приходит, но после ~5–6 секунд ретраев «мёртвой» модели. Если в этот момент
резервные модели тоже отдают 429 — SSE заканчивается `error llm_unavailable`, и владелец видит
«Репетитор не ответил».

**Почему так устроено:**

- `apps/backend/src/llm/llm.client.ts` — `send()` ретраит **любой** 429/5xx три раза (паузы
  0.5 → 1 → 2 с) ещё до того, как `streamWithFallback()` / `completeWithFallback()` перейдёт к
  следующей модели. Для «temporarily rate-limited upstream» это бесполезно: лимит висит на
  upstream-провайдере free-модели, а не на нашем запросе.
- `resolveModels(requested)` ставит явную модель первой и добавляет `LLM_MODELS`; список
  перебирается только после исчерпания ретраев. Кулдауна/памяти о недавних 429 нет — каждое
  следующее сообщение снова бьётся в ту же перегруженную модель.
- `DEFAULT_CHAT_MODEL = 'google/gemma-4-31b-it:free'` (`apps/backend/src/llm/llm-catalog.ts`),
  `DEFAULT_SETTINGS.llm.chat` — тот же. На проде в `settings` уже сохранён именно gemma.
- `LLM_MODELS` на проде: `nvidia/nemotron-3.5-super-vl:free, google/gemma-4-31b-it:free,
  google/gemma-4-26b-a4b-it:free, meta/muse-ember-1.1:free, nvidia/nemotron-3-ultra-550b-a55b:free`
  (`docker/env.tutor.example` при этом устарел — там llama/gemma-2, которых уже нет).

**Живая проверка каталога через прокси D27** (маленький запрос с `reasoning: { enabled: false }`):

| Модель | Ответ |
|---|---|
| `nvidia/nemotron-3.5-super-vl:free` | `200`, ~0.5–1.3 с |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | `200`, ~0.8–2.1 с |
| `google/gemma-4-31b-it:free` | `429 temporarily rate-limited upstream` |
| `google/gemma-4-26b-a4b-it:free` | `429 temporarily rate-limited upstream` |
| `meta/muse-ember-1.1:free` | `400 Reasoning is mandatory for this endpoint and cannot be disabled` |

`GET /api/v1/models` подтверждает, что все пять id существуют у провайдера — проблема не в
«снятой» модели, а в доступности/совместимости. `meta/muse-ember-1.1:free` в каталоге есть и
выбирается для общения, но с нашим `reasoning: enabled:false` может отвечать 400. `GET /api/llm/health`
проверяет только `LLM_MODELS`, поэтому «сломанная» модель каталога в health не видна.

## Acceptance criteria

- `DEFAULT_CHAT_MODEL` и `DEFAULT_SETTINGS.llm.chat` — модель, проверенная с
  `reasoning: { enabled: false }` (минимум `nvidia/nemotron-3.5-super-vl:free`). Каталог,
  дефолты и e2e-ожидания согласованы.
- При 429 на первой (явной) модели шлюз не тратит три ретрая: максимум один короткий повтор,
  затем сразу следующая модель из списка. Время до первого токена в занятии при «мёртвой»
  основной модели — не больше ~2 с (сейчас ~5–6 с). Ретраи 5xx/сетевых ошибок сохраняются.
- После 429 модель помечается «остывающей» на короткое окно (например, 60 с) и пропускается
  следующими вызовами; по истечении окна снова участвует. Если остывают все модели, перебор
  идёт по полному списку — занятие не должно падать из-за самого кулдауна.
- В каталоге нет моделей, которые заведомо не работают с отключёнными рассуждениями. Способ:
  заменить/убрать `meta/muse-ember-1.1:free`, проверить оставшиеся тем же запросом; подписи и
  `note` обновить. `supportsJson` для «мозга» остаётся обязательным и проверенным.
- `LLM_MODELS` в `docker/env.tutor.example` и `docs/areas/env-vars.md` синхронизированы с
  реально работающими free-моделями (или явно помечены как запасной путь).
- `llm_unavailable` отдаётся только после того, как перебраны все доступные варианты. На экране
  занятия остаётся русский текст без кода провайдера; в логах — по одной `warn`-строке на
  модель, без ключа и тела промпта.
- `GET /api/llm/health` и `npm run llm:ping` продолжают работать; желательно, чтобы health умел
  проверять и модели каталога (а не только `LLM_MODELS`), иначе выбор в `/settings` снова может
  оказаться «мёртвым» незамеченно.
- `npx tsc --noEmit` в `apps/backend` — без ошибок; существующие e2e (`settings`, `llm-health`,
  `chat-sessions-profile`) обновлены под новый дефолт и зелёные. Живой LLM в тестах не требуется.

## Подсказки по реализации

- Правки — **только бэкенд + доки/пример env** (фронт не обязателен; при желании можно добавить
  в `/settings` пометку «если модель перегружена, ответ придёт с резервной»).
- `apps/backend/src/llm/llm.client.ts`:
  - добавьте в `CallOptions` параметр вида `maxRetries` (0/1) и передавайте его из
    `streamWithFallback`/`completeWithFallback` для **первой/явной** модели; для остальных
    оставьте текущие 3 ретрая;
  - кулдаун удобно держать в `LlmClient` (`Map<model, untilMs>`), заполнять в `send()` при
    `status === 429`, а в `resolveModels()` фильтровать остывшие модели (если после фильтра пусто —
    вернуть полный список);
  - не увеличивайте `MAX_RETRY_AFTER_MS` и не ждите `Retry-After` десятки секунд: для free-моделей
    это только увеличивает задержку.
- `apps/backend/src/llm/llm-catalog.ts`: замените сломанную модель на проверенную (кандидаты —
  `nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`;
  обе отвечали 200 с `response_format`), поменяйте `DEFAULT_CHAT_MODEL`. Не добавляйте id, которые
  не проверили через прокси: каталог — единственный источник выбора владельца.
- `apps/backend/src/llm/llm.service.ts` — health сейчас перебирает `LLM_MODELS`; если расширяете,
  добавьте в ответ модели каталога с их статусом, не ломая текущую форму `{ ok, models, budget }`.
- `apps/backend/src/settings/settings.service.ts` — значение из БД уже санитизируется: после смены
  дефолта старый `llm.chat` останется, если он есть в каталоге; миграция не нужна.
- Доки: `docs/areas/llm.md` (раздел про ретраи/каталог), `docs/areas/env-vars.md`,
  `docker/env.tutor.example`; в `tasks/done` при завершении — короткий отчёт.

## Проверка

- `npx tsc --noEmit` в `apps/backend`.
- `npm run llm:ping` на стенде с ключом/прокси (или `GET /api/llm/health` под JWT) — `ok`.
- Ручной сценарий на стенде: отправить сообщение в занятии при заведомо 429-модели — ответ
  приходит быстро (резервная модель), без алерта `llm_unavailable`; повторная отправка не
  ждёт ту же модель снова (кулдаун).
- `npx playwright test e2e/tests/settings.spec.ts e2e/tests/llm-health.spec.ts
  e2e/tests/chat-sessions-profile.spec.ts --workers=1` (если стенд поднят; иначе — только
  typecheck и ручная проверка).

---

## Реализация (batch, 2026-12-12)

- **Что сделано**: `DEFAULT_CHAT_MODEL`/`DEFAULT_SETTINGS.llm.chat` = `nvidia/nemotron-3.5-super-vl:free`; при 429 у явной модели один короткий повтор (пауза ≤0.5 с, `Retry-After` ≤500 мс) и сразу переход к следующей модели (5xx/сеть — прежние 3 ретрая); кулдаун модели после 429 на 60 с (`Map<model, untilMs>` в `LlmClient`, фильтр в `resolveModels()`, при полном кулдауне — полный список); `llm_unavailable` только после перебора, одна `warn`-строка на модель; каталог очищен от `meta/muse-ember-1.1:free` (замена `nvidia/nemotron-3.5-lightning:free`); `GET /api/llm/health` дополнен необязательной секцией `catalog[]` с точным пингом по модели; `docker/env.tutor.example` и `docs/areas/env-vars.md` синхронизированы. Замер: ответ через резервную модель за 515 мс вместо ~5–6 с.
- **Файлы**: `apps/backend/src/llm/{llm.client,llm.types,llm-catalog,llm.service,llm.controller}.ts`, `apps/backend/src/llm/dto/llm-health.dto.ts`, `apps/backend/src/cli/llm-ping.ts`, `apps/backend/src/settings/settings.service.ts`, `docker/env.tutor.example`, `docs/areas/{llm,env-vars,backend-api-structure,database-entities-learning}.md`, `docs/testing.md`, `docs/context-index.md`, `docs/tutor/{50-risks-and-questions,70-runbook,90-state}.md`, `e2e/tests/{llm-catalog-resilience,llm-health,settings}.spec.ts`.
- **E2E**: `e2e/tests/llm-catalog-resilience.spec.ts` (2) + `llm-health` (5) + `settings` (4) + `chat-sessions-profile` (9) — 20 тестов зелёно.
- **Docs**: обновлены (см. выше).
- **Коммит**: `f667c03`.
- **Проверка**: `tsc --noEmit` (backend) OK; e2e зелёно; живой 429-сценарий воспроизведён на фейковом провайдере (2 запроса к мёртвой модели, ответ от резерва за 515 мс, повторный вызов модель пропускает).
- **Остаточное**: на проде `LLM_MODELS` в `docker/env` (не в git) всё ещё содержит `muse-ember` — синхронизировать при выкладке; в БД прода `settings.llm.chat` = gemma — после смены дефолта остаётся валидным, для самого быстрого пути выбрать Nemotron 3.5 Super в `/settings`.
