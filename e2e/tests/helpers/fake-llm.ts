import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Фейковый OpenAI-совместимый провайдер для e2e (`LLM_BASE_URL`).
 *
 * Зачем. Продуктивное повторение (`tasks/todo/02_cards_production_grading.md`)
 * проверяет **смысл** ответа: парафраз → `good`, мусор → `again`, неизвестная
 * оценка модели → `again`, найденные ошибки → журнал `error_events`. Живого
 * провайдера в тестах нет (`OPENROUTER_API_KEY` пуст, из РФ без VPN — 403), а
 * бесплатная модель не даёт детерминированного ответа. Поэтому провайдер
 * подменяется: сервер поднимается **в процессе самого Playwright-теста** и
 * отвечает на `POST {LLM_BASE_URL}/chat/completions` заранее известным JSON.
 *
 * Сценарий выбирается по маркеру в тексте ответа владельца. Маркеры — обычные
 * слова внутри ответа ученика (`zzq-paraphrase` и т.п.): промпт уходит в модель
 * целиком, текст ответа — его часть, поэтому маркер виден здесь и не требует
 * никаких хуков в бэкенде.
 *
 * Подключение стенда (backend читает `LLM_BASE_URL` только на старте, поэтому
 * его нужно перезапустить):
 *
 *   LLM_BASE_URL=http://127.0.0.1:4010/v1 OPENROUTER_API_KEY=sk-or-e2e-fake \
 *     npm run dev:backend:log
 *
 * `OPENROUTER_API_KEY` не проверяется (фейку он не нужен), но шлюз без него
 * отказывается звонить вообще (`llm_unavailable`) — поэтому он должен быть
 * непустым. `LLM_MODELS`/`settings.llm.brain` менять не нужно: наш сервер
 * принимает любую модель, лишь бы её id заканчивался на `:free`.
 *
 * Если backend не направлен сюда (очередь пуста, стенд с живым ключом или без
 * него), тесты семантики честно пропускаются — см. `FAKE_LLM_SETUP_HINT`.
 */

/** Порт фейка по умолчанию: должен совпадать с `LLM_BASE_URL` стенда. */
export const FAKE_LLM_PORT = Number(process.env.E2E_FAKE_LLM_PORT || 4010);

/** Маркеры сценариев внутри ответа владельца (наш «переключатель» поведения модели). */
export const FAKE_MARKERS = {
  /** Верный по смыслу парафраз → `good`. */
  paraphrase: 'zzq-paraphrase',
  /** Мусор вместо определения → `again`, близость около нуля. */
  gibberish: 'zzq-gibberish',
  /** Модель вернула оценку не из контракта (`excellent`) → сервер обязан дать `again`. */
  unknownRating: 'zzq-badrating',
  /** Ответ с ошибкой + две «фантазии» модели (чужая тема, фраза не из ответа). */
  errors: 'zzq-errors',
} as const;

/**
 * Готовые ответы владельца под каждый сценарий.
 *
 * `errors` содержит фразу, которую вернёт фейк: пост-обработка вырезает
 * `excerpt` **из ответа владельца**, поэтому фраза должна быть в тексте дословно.
 */
export const FAKE_ANSWERS = {
  paraphrase: `${FAKE_MARKERS.paraphrase} It is a thing with pages that you read.`,
  gibberish: `${FAKE_MARKERS.gibberish} asdf qwer zxcv`,
  unknownRating: `${FAKE_MARKERS.unknownRating} It is a long story with a lot of pages.`,
  errors: `${FAKE_MARKERS.errors} I go to school yesterday and it means a place where pupils study.`,
} as const;

/** Что фейк «ответил» в конкретном вызове. */
export type FakeScenario =
  | 'paraphrase'
  | 'gibberish'
  | 'unknown-rating'
  | 'errors'
  | 'fallback'
  | 'distill';

/** Один вызов модели: сценарий и время (для проверок «модель реально звали»). */
export interface FakeLlmHit {
  scenario: FakeScenario;
  at: number;
}

/** Поднятый фейковый провайдер. */
export interface FakeLlm {
  /** База для `LLM_BASE_URL` — без хвостового слэша (`…/v1`). */
  baseUrl: string;
  /** Фактический порт (может отличаться от запрошенного, если тот занят). */
  port: number;
  /** Все вызовы по порядку. */
  hits: FakeLlmHit[];
  /** Сколько было вызовов: конкретного сценария либо всех «продуктивных» (`production`). */
  count(scenario?: FakeScenario | 'production'): number;
  close(): Promise<void>;
}

/** Подсказка, как направить стенд на фейк — попадает в сообщение пропуска. */
export const FAKE_LLM_SETUP_HINT =
  'backend не направлен на фейковый провайдер. Перезапустите его с ' +
  `LLM_BASE_URL=http://127.0.0.1:${FAKE_LLM_PORT}/v1 и непустым OPENROUTER_API_KEY ` +
  `(LLM_BASE_URL=http://127.0.0.1:${FAKE_LLM_PORT}/v1 OPENROUTER_API_KEY=sk-or-e2e-fake npm run dev:backend:log)`;

/** Ответ на разбор ошибок (дистилляция): ошибок нет — дублей в журнале не будет. */
const DISTILL_REPLY = JSON.stringify({ errors: [], level_signal: 'same', lexicon_notes: [] });

/**
 * JSON-ответы фейка по сценарию.
 *
 * Форма — как у настоящей модели (`fsrs_rating`, `closeness`, `feedback`,
 * `errors[].topic`), включая «почти правильные» варианты: неизвестную оценку и
 * ошибки с чужой темой/выдуманной фразой. Именно их нормализует
 * `apps/backend/src/cards/production.prompt.ts`, и именно это проверяет спека.
 */
const SCENARIO_REPLIES: Record<Exclude<FakeScenario, 'distill'>, string> = {
  paraphrase: JSON.stringify({
    fsrs_rating: 'good',
    closeness: 0.85,
    feedback: 'Мысль верная: значение передано своими словами, ошибок нет.',
    errors: [],
  }),
  gibberish: JSON.stringify({
    fsrs_rating: 'again',
    closeness: 0.05,
    feedback: 'Ответ не про это слово — попробуйте сформулировать значение.',
    errors: [],
  }),
  'unknown-rating': JSON.stringify({
    // Не из контракта: сервер обязан превратить это в `again`, а не упасть и не «good».
    fsrs_rating: 'excellent',
    closeness: 0.7,
    feedback: 'Оценка пришла не по контракту — сервер нормализует её сам.',
    errors: [],
  }),
  errors: JSON.stringify({
    fsrs_rating: 'good',
    closeness: 0.8,
    feedback: 'Мысль верная, но время глагола перепутано.',
    errors: [
      {
        topic: 'tense_past_simple',
        excerpt: 'I go to school yesterday',
        correction: 'I went to school yesterday',
        confidence: 0.9,
      },
      // Тема вне справочника — пост-обработка обязана отбросить.
      {
        topic: 'not_a_real_topic',
        excerpt: 'and it means a place where pupils study',
        correction: 'этой ошибки не должно быть в журнале',
        confidence: 0.95,
      },
      // Фразы нет в ответе владельца — тоже отбросить (excerpt не выдумывается).
      {
        topic: 'articles',
        excerpt: 'this phrase is not in the owner answer',
        correction: 'x',
        confidence: 0.9,
      },
    ],
  }),
  fallback: JSON.stringify({
    fsrs_rating: 'again',
    closeness: 0.1,
    feedback: 'Ответ не распознан.',
    errors: [],
  }),
};

/** Тело запроса к модели в объёме, который нужен фейку. */
interface ChatRequestBody {
  model?: unknown;
  messages?: Array<{ content?: unknown }>;
}

/** Сценарий и тело ответа по тексту запроса к модели. */
function replyFor(text: string): { scenario: FakeScenario; content: string } {
  // Дистилляция просит `level_signal`/`lexicon_notes`, продукция — `fsrs_rating`.
  if (text.includes('level_signal')) return { scenario: 'distill', content: DISTILL_REPLY };
  if (text.includes(FAKE_MARKERS.errors)) {
    return { scenario: 'errors', content: SCENARIO_REPLIES.errors };
  }
  if (text.includes(FAKE_MARKERS.paraphrase)) {
    return { scenario: 'paraphrase', content: SCENARIO_REPLIES.paraphrase };
  }
  if (text.includes(FAKE_MARKERS.gibberish)) {
    return { scenario: 'gibberish', content: SCENARIO_REPLIES.gibberish };
  }
  if (text.includes(FAKE_MARKERS.unknownRating)) {
    return { scenario: 'unknown-rating', content: SCENARIO_REPLIES['unknown-rating'] };
  }
  return { scenario: 'fallback', content: SCENARIO_REPLIES.fallback };
}

/** Один `listen` с известным портом; ошибка (`EADDRINUSE`) — наружу. */
function tryListen(server: http.Server, port: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port);
  });
}

/**
 * Поднимает фейк. Порт занят (прошлый прогон не закрыл сокет) — берём свободный:
 * тест увидит, что backend ходит не к нам, и пропустит модельные сценарии, а не
 * упадёт «на пустом месте».
 */
export async function startFakeLlm(port = FAKE_LLM_PORT): Promise<FakeLlm> {
  const hits: FakeLlmHit[] = [];

  const server = http.createServer((req, res) => {
    // Список моделей шлюзу не нужен, но пусть отвечает по-человечески.
    if (req.method === 'GET' && String(req.url ?? '').includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [] }));
      return;
    }

    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      let payload: ChatRequestBody | null = null;
      try {
        payload = JSON.parse(raw) as ChatRequestBody;
      } catch {
        payload = null;
      }

      const text = (Array.isArray(payload?.messages) ? payload.messages : [])
        .map((message) => String(message?.content ?? ''))
        .join('\n');
      const { scenario, content } = replyFor(text);
      hits.push({ scenario, at: Date.now() });

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `chatcmpl-e2e-${hits.length}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: String(payload?.model ?? 'e2e-fake:free'),
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 64, completion_tokens: 32, total_tokens: 96 },
        }),
      );
    });
  });

  let actualPort: number;
  try {
    actualPort = await tryListen(server, port);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    actualPort = await tryListen(server, 0);
  }

  return {
    baseUrl: `http://127.0.0.1:${actualPort}/v1`,
    port: actualPort,
    hits,
    count(scenario?: FakeScenario | 'production'): number {
      if (!scenario) return hits.length;
      if (scenario === 'production') return hits.filter((hit) => hit.scenario !== 'distill').length;
      return hits.filter((hit) => hit.scenario === scenario).length;
    },
    async close(): Promise<void> {
      // Keep-alive соединения backend не должны держать сервер открытым.
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
