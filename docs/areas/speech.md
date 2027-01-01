# Голосовой ввод: распознавание речи (`apps/backend/src/speech/`, `apps/frontend/app/composables/useSpeechRecorder.ts`)

Голосовой ввод в занятии (этап 12.1, D24): кнопка-микрофон в композере `/chat/:id`,
запись идёт до ручного стопа (автостопа нет), аудио транскрибируется **сервером**
через Groq STT (`whisper-large-v3-turbo`), распознанный текст дописывается в поле
ввода и отправляется обычной кнопкой. Чат, SSE, мягкая коррекция и журнал ошибок
работают по тексту реплики — им ничего менять не нужно. Аудио на сервере не
хранится и в БД не попадает.

## Ключевые файлы

| Файл | Роль |
|---|---|
| `apps/backend/src/speech/speech.config.ts` | Конфиг из env: `GROQ_API_KEY`, `SPEECH_BASE_URL` (дефолт `https://api.groq.com/openai/v1`), `SPEECH_STT_MODEL` (`whisper-large-v3-turbo`), `SPEECH_PROXY_URL` (пусто → `LLM_PROXY_URL`). Токен `SPEECH_CONFIG`, лимит 25 МБ, таймаут 60 с |
| `apps/backend/src/speech/speech.client.ts` | HTTP-клиент Groq: multipart `file` + `model` + `response_format=json` (+ `language`, только если задан), undici + `ProxyAgent`/`Agent`, таймаут 60 с, один повтор на 5xx/сеть, 429 без долгих ретраев, `maskSpeechSecret` (ключ не попадает в ошибки) |
| `apps/backend/src/speech/speech.service.ts` | Валидация файла (пустой / не аудио / > 25 МБ), вызов клиента, маппинг ошибок в HTTP, **одна** строка лога на попытку: модель, размер, длительность запроса, итог — без текста и ключа |
| `apps/backend/src/speech/speech.controller.ts` | `POST /api/speech/transcriptions` под `JwtAuthGuard`, multer-лимит 25 МБ, `@HttpCode(200)` |
| `apps/backend/src/speech/speech.module.ts` | `SpeechModule` (`loadSpeechConfigFromEnv` через `useFactory`, строка конфига при старте без ключа); подключён в `AppModule` |
| `apps/frontend/app/utils/speech.ts` | Состояния (`SpeechPhase`), `SPEECH_ERROR_TEXTS` (русские тексты ошибок и подписи), выбор MIME (`audio/webm;codecs=opus` → `audio/mp4`/`audio/ogg`), формат таймера, `appendSpeechText`, `speechErrorForStatus` |
| `apps/frontend/app/composables/useSpeechRecorder.ts` | `idle` → `requesting` → `recording` → `transcribing` → `idle`/`error`: getUserMedia, MediaRecorder, таймер, освобождение трека при стопе/уходе, сохранение последнего Blob для «Повторить», POST `/api/speech/transcriptions` |
| `apps/frontend/app/components/chat/VoiceButton.vue` | Кнопка микрофона 36×36 (`aria-label="Голосовой ввод"`), состояния: пульсация + «Слушаю м:сс», «Распознаю…», запрос доступа, ошибка/недоступность с подсказкой |
| `apps/frontend/app/components/chat/Composer.vue` | Микрофон рядом с полем ввода; распознанный текст дописывается к набранному через пробел, фокус в поле; ошибка — `UAlert` + «Повторить»; без автоотправки |
| `apps/frontend/app/pages/design.vue` | Блок «Голосовой ввод» на витрине: `VoiceButton` в четырёх состояниях на моковых данных |

## API

`POST /api/speech/transcriptions` (JWT, multipart):

- `file` — аудио ≤ 25 МБ (`audio/*`: webm/opus, mp4/m4a, ogg, wav, mp3);
- `language` — необязательно: `en` | `ru`; по умолчанию не передаётся, Groq
  определяет язык сам (переключатель в UI не делаем).

Ответ: `200 { text: string }`. Пустой текст — тоже `200 { text: "" }`; UI показывает
«Ничего не расслышал» и не меняет набранное.

Ошибки `{ code, message }` (русский текст, без кодов провайдера и ключа):

| HTTP | Код | Когда |
|---|---|---|
| 400 | `speech_empty`, `speech_not_audio` | Пустой файл / поле `file` не пришло; MIME не `audio/*`; неизвестный `language` (ошибка валидации DTO) |
| 413 | — | Файл больше 25 МБ (multer/сервис) |
| 429 | `speech_rate_limited` | Лимит Groq: «Слишком много запросов, попробуйте через минуту» |
| 502 | `speech_unavailable` | 5xx/ошибка Groq после одного повтора |
| 503 | `speech_not_configured` | Нет `GROQ_API_KEY`: «Распознавание речи не настроено» |
| 504 | `speech_timeout` | Таймаут запроса к Groq (60 с) или 504 провайдера |

Ключ Groq не попадает ни в ответы, ни в ошибки (`maskSpeechSecret` вырезает сам
ключ, `gsk_…` и `Bearer …`), ни в логи.

## Приватность и лог

- Аудио живёт только в памяти запроса (буфер multer) и уходит в Groq; на диск и в
  БД не пишется, истории голосовых клипов нет.
- В БД попадает только текстовая реплика обычным `POST /api/sessions/:id/messages`.
- В лог — ровно одна строка на распознавание:
  `Речь: модель=whisper-large-v3-turbo bytes=… durationMs=… итог=ok|empty|not_configured|rate_limited|timeout|upstream`.
  Текста реплики и ключа в строке нет.

## Фронтенд: сценарий

1. Клик по микрофону: проверка HTTPS/localhost и поддержки `MediaRecorder` /
   `getUserMedia`; `getUserMedia({ audio: true })` → запись (предпочитается
   `audio/webm;codecs=opus`, Safari/iOS — `audio/mp4`). Пока идёт запись — видимая
   метка «Слушаю м:сс» с пульсацией (не только цветом).
2. Клик ещё раз — стоп (трек сразу освобождается) → «Распознаю…» →
   `POST /api/speech/transcriptions` (multipart `file` без поля `language`).
3. Непустой текст дописывается к набранному через пробел (`appendSpeechText`), фокус
   возвращается в поле; отправка — обычной кнопкой. Автоотправки нет.
4. Ошибки: нет доступа к микрофону, браузер без MediaRecorder/getUserMedia (кнопка
   недоступна + подсказка), HTTP (не HTTPS) на не-localhost («Нужен HTTPS или
   localhost»), 400/413/429/502/503/504, пустой текст («Ничего не расслышал»),
   сеть. Набранное не меняется, последний Blob остаётся в памяти — «Повторить»
   отправляет его же (или заново запускает запись, если ошибка была до записи).

## Env

`GROQ_API_KEY`, `SPEECH_BASE_URL`, `SPEECH_STT_MODEL`, `SPEECH_PROXY_URL` — см.
`docs/areas/env-vars.md`. Локально ключ лежит в `apps/backend/.env.local`
(gitignored), на проде — в `docker/env`.

## Тесты

- **backend e2e** `e2e/tests/speech.spec.ts` (API, фейковый Groq-провайдер
  `e2e/tests/helpers/fake-speech.ts`): 401 без JWT; 400 пустой/не аудио/неизвестный
  `language`; 413 > 25 МБ; 503 без ключа (если стенд без ключа, иначе честный skip);
  200 `{ text }` + проверка multipart-полей в фейке (`model`, `response_format`,
  `file`, `language` не ушёл при авто); 200 с `language=en`; пустой текст;
  429/504/5xx → 502 после одного повтора; удачный повтор; ключ не светится.
- **UI e2e** `e2e/tests/chat-voice.spec.ts`: стабы `getUserMedia`/`MediaRecorder`
  через `addInitScript` и `POST /api/speech/transcriptions` через `page.route`:
  запись → таймер → стоп → текст в поле → правка → отправка → ответ репетитора;
  permission denied; пустой текст + «Повторить»; 503; браузер без MediaRecorder.
- **unit** `apps/frontend/tests/useSpeechRecorder.test.mjs` (`npm run test:unit`,
  встроенный `node:test`, без новых зависимостей): старт/стоп, `onText`, FormData,
  освобождение трека, повторная запись; ошибки доступа, пустой текст, 503/429/сеть,
  HTTPS/поддержка; `dispose` на уходе.

Запуск с фейком (backend читает `SPEECH_BASE_URL` только на старте):

```bash
SPEECH_BASE_URL=http://127.0.0.1:4011/v1 npm run dev:backend:log
NO_PROXY=localhost,127.0.0.1,::1 npx playwright test --config=playwright.config.mts e2e/tests/speech.spec.ts
```

Без направления стенда на фейк модельные кейсы пропускаются с
`FAKE_SPEECH_SETUP_HINT` (порт — `E2E_FAKE_SPEECH_PORT`, дефолт 4011).

## Ограничения (осознанно вне рамок)

Озвучка ответов (12.2), голосовой режим без текстового окна (12.3), стоп-слова,
хранение аудио и истории голосовых реплик, стриминговое/реалтайм-распознавание,
оценка произношения. Автопереключателя языка нет: язык определяет модель; поле
`language` в API оставлено на будущее.
