# Голос: распознавание речи (12.1) и озвучка ответов (12.2)

Модуль `speech/` на бэкенде и голосовые элементы на фронтенде. Задача 12.1 —
голосовой ввод (Groq STT), задача 12.2 — озвучка ответов репетитора локальным
Piper (D24). Ниже сначала STT, затем TTS.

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
| `apps/backend/src/speech/tts.config.ts` | Конфиг TTS из env: `TTS_ENABLED` (пусто → включена при найденной модели), `PIPER_BIN` (дефолт `python3 -m piper`), `PIPER_MODEL_PATH` (`./data/tts/en_US-ryan-high.onnx`), каталог кэша `TTS_CACHE_DIR` (`./data/tts`), `PIPER_TIMEOUT_MS` (15000). Токен `TTS_CONFIG` |
| `apps/backend/src/speech/tts.validation.ts` | Чистые правила TTS: скорость 0.7..1.3 с шагом 0.05, текст 1..2000, русские тексты ошибок (общие с `settings` и unit-тестами) |
| `apps/backend/src/speech/dto/synthesize.dto.ts` | DTO `POST /api/speech/tts` (`text`, `speed?`), class-validator с русскими сообщениями |
| `apps/backend/src/speech/tts.service.ts` | `TtsService`: кэш `<sha256(text + '\n' + speed)>.wav`, атомарная запись tmp→rename, общий in-flight запрос на ключ, запуск Piper (`-m`, `-c`, `-i`, `-f`, `--length-scale 1/speed`), таймаут, ошибки 400/502/503, одна строка лога без текста |
| `apps/backend/src/speech/tts.controller.ts` | `POST /api/speech/tts` под `JwtAuthGuard`: `200 audio/wav` + `X-TTS-Cache: hit|miss` (плюс `TtsController` в `SpeechModule`) |
| `apps/frontend/app/composables/useSpeechOutput.ts` | Озвучка: `POST /api/speech/tts`, blob URL, `Audio`, состояния `idle`/`loading`/`playing`, `stop`, переключатель в `localStorage` (`tts-enabled`), одна озвучка за раз, освобождение blob URL, тихий `onError` |
| `apps/frontend/app/components/chat/SpeechToggle.vue` | Переключатель «Озвучка» в шапке `/chat/:id`: динамик 36×36, `aria-pressed` |
| `apps/frontend/app/components/chat/SpeakButton.vue` | Кнопка «Озвучить» 36×36 у ответа репетитора: `idle` / `loading` (спиннер) / `playing` («Остановить озвучку») |
| `apps/frontend/app/components/settings/SpeechSpeed.vue` | Секция «Голос» на `/settings`: ползунок «Скорость речи» 0.7–1.3 (шаг 0.05) → `PATCH /api/settings { speech: { ttsSpeed } }` |
| `e2e/fixtures/fake-piper.sh` | Заглушка Piper для e2e: пишет валидный WAV 22050 Гц mono, считает вызовы, режимы `ok`/`fail`/`slow` через `/tmp/ec-fake-piper` |
| `scripts/fetch-piper-voice.mjs` | Скачивание голоса `en_US-ryan-high.onnx` + `.onnx.json` с HF (проверка размера ~120 МБ, пропуск если уже есть; `--force`, `--out`) |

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

## Озвучка ответов (TTS, этап 12.2, D24)

Текст ответа репетитора синтезируется **на сервере** локальным Piper
(`piper-tts 1.9.3`, голос `en_US-ryan-high`, 22.05 кГц mono) и приходит wav;
фронт проигрывает его через `Audio`. Внешняя сеть для синтеза не нужна.

### API

`POST /api/speech/tts` (JWT, `{ text: string, speed?: number }`):

- `text` — 1..2000 символов (пробелы по краям снимаются);
- `speed` — необязательно, 0.7..1.3 с шагом 0.05 (дефолт 1.0) — та же скорость,
  что в `settings.speech.ttsSpeed`; сервер передаёт Piper `--length-scale = 1 / speed`.

Ответ: `200 audio/wav`, заголовок `X-TTS-Cache: miss|hit`. Кэш —
`TTS_CACHE_DIR/<sha256(text + '\n' + speed)>.wav`: повтор того же текста и
скорости Piper не запускает; запись атомарная (tmp → rename); параллельные
запросы одного ключа ждут один синтез и получают тот же ответ с
`X-TTS-Cache: hit` (в логе — `итог=shared`), а если общий синтез упал — все
ждущие получают тот же `502` с русским текстом. Кэш и модель — в `apps/backend/data/tts`
(gitignored; на проде кэш `/data/tts`, голос в образе).

Ошибки `{ code, message }` (русские тексты):

| HTTP | Код | Когда |
|---|---|---|
| 400 | `tts_empty_text`, `tts_text_too_long`, `tts_invalid_speed` (или ошибка DTO) | Пустой/пробельный или длинный текст, скорость вне 0.7..1.3 / не кратна 0.05 |
| 503 | `tts_disabled` | `TTS_ENABLED=false` или файл модели не найден — «Озвучка недоступна» |
| 502 | `tts_failed`, `tts_timeout` | Piper упал/не записал валидный WAV или не уложился в `PIPER_TIMEOUT_MS` (15 с) |

В лог — одна строка на запрос:
`Озвучка: speed=… chars=… durationMs=… cache=hit|miss|- итог=ok|shared|empty|too_long|invalid_speed|disabled|no_model|failed|timeout`,
без текста реплики.

### Настройки

`settings.speech = { ttsSpeed: 1.0, stopWords: [...] }` — секция в `GET/PATCH /api/settings`
(`ttsSpeed`: 0.7..1.3/шаг 0.05, чтение битого значения → 1.0; `stopWords`: ≤20 фраз × ≤40
символов, дефолт — 8 фраз, см. «Голосовой режим»; отдельной миграции не нужно — JSON в
`settings`). Значения общие на все устройства; `ttsSpeed` уезжает в `POST /api/speech/tts`.
Правятся на `/settings` → «Голос» (`SpeechSpeed.vue`), в чате — кнопкой текущей скорости в
шапке `/chat/:id`, и на экранах голосового режима.

### Фронтенд: сценарий

1. **Переключатель «Озвучка»** в шапке `/chat/:id` (`SpeechToggle`, иконка-динамик
   36×36, `aria-pressed`, `localStorage.tts-enabled`): при включённом новый
   успешный ответ репетитора после окончания SSE озвучивается автоматически
   (не оборванный, не после «Стоп»/ошибки).
2. **Кнопка «Озвучить»** у ответа (`SpeakButton`, 36×36 в `ChatMessage`):
   синтез + проигрывание; пока грузится — «Загрузка озвучки»; пока играет —
   «Остановить озвучку» (повторный клик — стоп).
3. **Остановка**: новый ответ/отправка реплики, «Стоп» генерации, уход со
   страницы, выключение переключателя; одновременно звучит не больше одной
   озвучки. Blob URL освобождается при стопе/окончании/уходе.
4. **Ошибки**: тихий русский тост (`useToast`, сообщение на экране остаётся):
   503 — «Озвучка недоступна», 502 — «Не удалось озвучить текст — попробуйте ещё
   раз», 400 — текст сервера, сеть — «Не удалось связаться с сервером…».
5. **Витрина `/design`**: блок «Озвучка» — переключатель вкл/выкл, кнопка
   (idle/loading/playing), ползунок скорости на моковых данных.

### Env

`TTS_ENABLED`, `PIPER_BIN`, `PIPER_MODEL_PATH`, `TTS_CACHE_DIR`,
`PIPER_TIMEOUT_MS` — см. `docs/areas/env-vars.md`. Локально модель и движок:
`node scripts/fetch-piper-voice.mjs` (120 МБ в `apps/backend/data/tts`, в git не
кладётся) и `pip install piper-tts==1.9.3`; на стенде агента —
`/srv/projects/.piper/piper.sh` + `/srv/projects/.piper/en_US-ryan-high.onnx`
(обёртка `PYTHONPATH=/srv/projects/.piper/pylibs exec python3 -m piper "$@"`).

### Лицензии

- `piper-tts` (OHF-Voice/piper1-gpl) — **GPL-3.0**, запускается отдельным
  процессом/пакетом; для личного некоммерческого проекта ок.
- Голос `en_US-ryan-high` — RyanSpeech, **CC BY-NC-SA 4.0** (только
  некоммерческое использование; атрибуция в этом разделе и в README скрипта).
- В git голос (120 МБ) не кладём: `apps/backend/data/tts/` в `.gitignore`.

### Тесты

- **backend e2e** `e2e/tests/tts.spec.ts` с заглушкой `e2e/fixtures/fake-piper.sh`:
  401 без JWT; 400 пусто/пробелы/>2000/скорость вне границ и не по шагу;
  200 `audio/wav` + валидный RIFF/WAVE 22050 Гц mono 16 бит + `X-TTS-Cache: miss`;
  кэш (`hit`, счётчик вызовов не растёт); другой `speed` → `miss` и
  `--length-scale = 1/speed`; параллельные запросы одного ключа — один синтез;
  502 при падении и при таймауте (15 с); 503 при `TTS_ENABLED=false`.
- **UI e2e** `e2e/tests/chat-tts.spec.ts`: `page.route('**/api/speech/tts')` →
  фейковый WAV, стаб `HTMLMediaElement.play/pause` через `addInitScript`:
  переключатель + localStorage + автоозвучка после SSE + выключение глушит;
  кнопка «Озвучить»/повторный клик/новое сообщение обрывает; «Стоп» генерации
  обрывает; 503 → тихий тост, сообщение на месте; ползунок `/settings` → PATCH
  → `speed` в теле TTS; блок `/design`.
- **unit** `apps/frontend/tests/useSpeechOutput.test.mjs` (состояния, стоп,
  переключатель, одна озвучка, ошибки, blob URL) и
  `apps/backend/tests/tts-validation.test.mjs` (валидация `speed` 0.7..1.3/шаг
  0.05 — та же функция, что в DTO и настройках); запуск `npm run test:unit`.

**Как провязать фейка (e2e).** Переменные читаются бэкендом только на старте:
в `apps/backend/.env.local` (gitignored) добавить и перезапустить backend
(`npm run dev:backend:log`):

```bash
TTS_ENABLED=true
PIPER_BIN=/srv/projects/english-coach/e2e/fixtures/fake-piper.sh
PIPER_MODEL_PATH=/srv/projects/.piper/en_US-ryan-high.onnx   # любой существующий файл модели
TTS_CACHE_DIR=./data/tts
```

Без этого синтезирующие кейсы `tts.spec.ts` пропускаются с
`FAKE_PIPER_SETUP_HINT`, а 401/400 проверяются всегда. Для 503-кейса стенд
перезапускают с `TTS_ENABLED=false` (иначе пропуск с `DISABLED_TTS_HINT`).
Состояние заглушки — `/tmp/ec-fake-piper` (`mode`: `ok`/`fail`/`slow`, `count`,
`last-input`, `last-scale`), спека управляет им сама.

Живой smoke (не в e2e): `PIPER_BIN=/srv/projects/.piper/piper.sh`,
`PIPER_MODEL_PATH=/srv/projects/.piper/en_US-ryan-high.onnx`, `TTS_ENABLED=true`;
`POST /api/speech/tts` с JWT → `audio/wav` (~174 КБ на 4 с, 2.6 с синтеза),
повтор → `X-TTS-Cache: hit`; обратная транскрибация Groq
(`whisper-large-v3-turbo`) совпадает с входным текстом.

## Голосовой режим (12.3, D24)

Два вида одного hands-free цикла (решение владельца 2027-01-02), общий вход — кнопка
«Голосовой режим» в шапке `/chat/:id`: открывает меню **«С чатом»** / **«Без чата»**. Реплики
сохраняются в то же занятие (`POST /api/sessions/:id/messages`, `kind=chat`), настройки общие —
`settings.speech.stopWords` и `settings.speech.ttsSpeed`.

- **С чатом (стандартный)** — на `/chat/:id` без перехода: лента сообщений остаётся видимой,
  вместо композера — голосовая панель `VoiceChatPanel` (мини-`VoiceOrb` 80px с той же анимацией
  состояний, строка статуса `aria-live` с теми же текстами, «Настройки голоса», крестик выхода).
  Распознанный текст (стоп-фразы вырезаны) **автоотправляется** обычным `POST
  /api/sessions/:id/messages` и появляется в ленте сообщением ученика (видимая транскрибация);
  ответ репетитора приходит тем же SSE-механизмом в ленту текстом и озвучивается; по окончании
  аудио — снова «слушаю». Промежуточный текст во время записи не показывается. Выход — крестик
  панели или `Esc`: сессия/озвучка останавливаются, возвращается обычный композер. Лента и SSE не
  дублируются: `useVoiceSession` получает `sendMessage`/`abortMessage`, которые используют
  `useChatStream` и `refresh()` страницы.
- **Без чата** — существующий полноэкранный экран `/voice/:id` (`pages/voice/[id].vue`,
  `layout: false`): большой круг, ленты нет, текст ответа только озвучивается; выход —
  крестик/`Esc` → назад в `/chat/:id`.

### Скорость речи в чате

Рядом с переключателем «Озвучка» в шапке `/chat/:id` — компактная кнопка текущей скорости
(подпись `1.00×`/`1.20×`, `aria-label="Скорость речи: 1.00×"`), видна всегда (нужна и ручной кнопке
«Озвучить»). Клик открывает поповер: ползунок «Скорость речи» 0.7–1.3 (шаг 0.05), значение и
подсказка диапазона. Изменение сразу применяется к следующей озвучке (ручная «Озвучить»,
автоозвучка, голосовая сессия) и сохраняется с debounce 350 мс через `PATCH /api/settings
{ speech: { ttsSpeed } }` в тот же `settings.speech.ttsSpeed`, что `/settings` и `/voice/:id`;
ошибка сохранения — тихий русский тост.

### Цикл

`idle → listening → transcribing → thinking → speaking → listening` (+ `error`), стейт-машина —
`composables/useVoiceSession.ts`; запись/финальная транскрибация — `useSpeechRecorder` (12.1),
озвучка — `useSpeechOutput` (12.2):

1. Вход в режим (оба вида) сразу начинает слушать — «включаешь режим — тебя слушают»;
   тап по кругу (`VoiceOrb.vue`, ≈45% меньшей стороны, max 320px, min 64px) останавливает
   реплику (запись идёт до тапа или стоп-слова, автостопа по тишине нет).
2. Тап (или стоп-слово) → финальная транскрибация всей записи `POST /api/speech/transcriptions`.
3. Непустой текст (стоп-фразы вырезаны) → **автоотправка** `POST /api/sessions/:id/messages`;
   SSE (`start`/`delta`/`done`) собирается целиком, на экране не показывается.
4. `POST /api/speech/tts` со скоростью `settings.speech.ttsSpeed` → `ended` аудио → автоматически
   снова `listening` (новая запись без тапа).
5. Тап во время `transcribing`/`thinking`/`speaking` — **barge-in**: обрыв запроса/SSE/аудио и
   сразу новая запись.
6. Пустой текст (или после вырезания стоп-фраз ничего не осталось) не отправляется: возврат в
   «слушаю» с подсказкой «Не расслышал, попробуйте ещё раз».

### Стоп-слова

`settings.speech = { ttsSpeed, stopWords }` в `GET/PATCH /api/settings`. Дефолт:
`stop, done, that's all, finished, стоп, готово, хватит, всё`; валидация: массив строк ≤20 фраз,
каждая после обрезки пробелов ≤40 символов; пустой массив валиден («только ручной тап»);
битое значение при чтении → дефолт (`apps/backend/src/speech/stop-words.validation.ts`, DTO
`SpeechSettingsDto`). Панель «Настройки голоса» (`components/voice/VoiceSettingsPanel.vue`,
`USlideover`) — textarea через запятую, доступна на экране до старта и во время диалога.

Детекция — **probe-запись** параллельно основному `MediaRecorder` на том же потоке: сегменты
~8 с (отдельный `MediaRecorder`; стоп сегмента → сразу старт следующего), каждый сегмент уходит в
`POST /api/speech/transcriptions`. Если в тексте сегмента есть стоп-фраза (нормализация:
регистр, `ё→е`, пунктуация/апострофы, строгие границы слов, ru/en, многословные фразы —
`utils/speech.ts`: `findStopPhrase`/`hasStopPhrase`/`removeStopPhrases`), основная запись
останавливается, а стоп-фразы вырезаются из финального текста перед отправкой.

Лимиты Groq free — 10 RPM / 100 RPD / 30 мин в час / 2 ч в сутки: 8-секундные пробы дают
≈7.5 запросов/мин и ~13 мин монолога в сутки на 100 запросах. При `429` на probe probe-запись
отключается (деградация до ручного тапа), тост «Лимит распознавания, продолжу без стоп-слов»;
основная запись продолжается. Деградация и «Озвучка недоступна» живут в пределах голосового
входа: выход из режима (`dispose`) и повторный вход снова пробуют стоп-слова и озвучку.

### Ошибки и деградация

- Нет доступа к микрофону, браузер без `MediaRecorder`/`getUserMedia`, HTTP не localhost — русский
  текст ошибки + «Повторить», состояние сбрасывается.
- `429`/`502`/`503` финальной транскрибации, ошибка/обрыв SSE — статус «Ошибка», русский текст +
  «Повторить».
- `503` TTS — диалог продолжается без озвучки: статус/подсказка «Озвучка недоступна», синтез до
  конца сессии не запрашивается, после ответа снова «слушаю». Прочие ошибки TTS — «Ошибка» +
  «Повторить».
- Круг не зависает: каждое состояние сбрасывается в `error` или следующий шаг; `dispose` на
  уходе освобождает поток, таймеры probe, аудио и `AudioContext`.

### Файлы и настройки

| Файл | Роль |
|---|---|
| `apps/backend/src/speech/stop-words.validation.ts` | Чистые правила стоп-слов: дефолт, ≤20 фраз, ≤40 символов, нормализация; общие для DTO и unit |
| `apps/backend/src/settings/dto/update-settings.dto.ts`, `settings.service.ts` | `speech.stopWords` в `GET/PATCH /api/settings` (частичный PATCH, чтение битого → дефолт) |
| `apps/frontend/app/pages/chat/[id].vue` | `/chat/:id`: лента, композер, шапка с меню «Голосовой режим» («С чатом» / «Без чата»), inline-панель `VoiceChatPanel` вида «С чатом», кнопка-поповер скорости речи (12.3) |
| `apps/frontend/app/pages/voice/[id].vue` | `/voice/:id` (вид «Без чата»): полноэкранный экран режима: круг, статус `aria-live`, скорость, настройки, `Esc` |
| `apps/frontend/app/components/voice/VoiceChatPanel.vue` | Панель вида «С чатом» вместо композера: мини-круг, статус `aria-live`, «Настройки голоса», выход |
| `apps/frontend/app/components/voice/VoiceOrb.vue` | Круг-кнопка: состояния/анимации/`--orb-level`, `prefers-reduced-motion` + подписи; `size="lg"` (45vmin ≤ 320px) и `size="sm"` (80px) |
| `apps/frontend/app/components/voice/VoiceSettingsPanel.vue` | Панель «Настройки голоса» (стоп-слова через запятую) |
| `apps/frontend/app/composables/useVoiceSession.ts` | Стейт-машина цикла, barge-in, probe-стоп-слова, SSE (или `sendMessage`/`abortMessage` страницы для «С чатом»), деградация, `AnalyserNode`-уровень |
| `apps/frontend/app/utils/speech.ts` | `VOICE_TEXTS`, `STOP_WORDS_DEFAULT`, `normalizeStopWords`, `findStopPhrase`/`removeStopPhrases` |
| `apps/frontend/app/composables/useSpeechRecorder.ts`, `useSpeechOutput.ts` | 12.1/12.2: добавлены `stream` (поток для probe/амплитуды) и `audioElement` (амплитуда озвучки) |

Экран описан в `DESIGN.md` §5 «Голосовой режим». Амплитуда круга: `AnalyserNode` на потоке
микрофона (`listening`) и на проигрываемом аудио (`speaking`); при `prefers-reduced-motion: reduce`
анимации выключаются, внутри круга остаются подписи состояний.

### Тесты

- **unit** `apps/frontend/tests/useVoiceSession.test.mjs` (полный цикл, barge-in в озвучке и
  «думаю», пустой текст, ошибки микрофона/STT/SSE/TTS, probe-сегменты и стоп-слово, 429 →
  деградация), `apps/frontend/tests/stopWords.test.mjs` (регистр/пунктуация/границы слов/ru/en/
  многословные фразы/вырезание), `apps/backend/tests/stop-words-validation.test.mjs` (дефолт,
  ≤20, ≤40, битые значения).
- **UI e2e** `e2e/tests/voice-mode.spec.ts`: стабы `getUserMedia`/`MediaRecorder`/`AudioContext`/
  `AnalyserNode`/`HTMLMediaElement.play/pause` через `addInitScript`, `page.route` на
  `/api/speech/**` и SSE чата; меню → «Без чата» → экран, тап → запись → тап → автоотправка →
  озвучка → снова «слушаю»; barge-in; отказ микрофона / браузер без API; стоп-слово
  останавливает запись и вырезается из текста; `prefers-reduced-motion`; настройки стоп-слов и
  ползунок скорости. `e2e/tests/chat-voice-mode.spec.ts` — вид «С чатом» (панель вместо
  композера, лента видит распознанный текст и ответ, озвучка, `Esc`/крестик) и кнопка скорости
  в шапке (`PATCH /api/settings` → `speed` в TTS, ошибка → тост).
- **design-check** на `/voice/:id` и `/chat/:id` (390/1440 × light/dark) — 0 ошибок консоли,
  axe critical/serious 0, `overflowX 0`.

## Ограничения (осознанно вне рамок)

Смена голоса/несколько голосов, русский голос, SSML, стриминг аудио частями, озвучка
карточек/словаря/читалки и упражнений, реалтайм-стриминг голоса (WebRTC/OpenAI Realtime),
голосовые команды кроме стоп-слов, хранение аудио и истории голосовых реплик, оценка
произношения. Автопереключателя языка нет: язык определяет модель; поле `language` в API
оставлено на будущее.
