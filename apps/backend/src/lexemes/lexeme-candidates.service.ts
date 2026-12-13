import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { z } from 'zod';
import { fallbackModel } from '../llm/llm-catalog';
import { LlmService } from '../llm/llm.service';
import { ProfileService } from '../profile/profile.service';
import { SettingsService } from '../settings/settings.service';
import { LexemeEntity } from './entities/lexeme.entity';
import {
  EXTRACT_CANDIDATES_MAX,
  EXTRACT_CHUNK_WORDS_MAX,
  EXTRACT_CONTEXT_MAX,
  EXTRACT_MAX_TOKENS,
  EXTRACT_TEMPERATURE,
  EXTRACT_TEXT_MAX,
  EXTRACT_TRANSLATION_MAX,
  buildExtractionMessages,
  type ExtractionMessage,
  type ExtractionSource,
} from './extraction.prompt';

/**
 * Кандидаты в словарь — **общий** источник для занятия и сочинения.
 *
 * Промпт, схема ответа, пост-обработка, поиск контекста и отметки «уже есть»
 * живут здесь одни: `POST /api/sessions/:id/lexeme-candidates` и
 * `POST /api/essays/:id/lexeme-candidates` отличаются только тем, какой текст
 * дали модели и где искать реальное предложение-контекст. Поэтому сервис
 * принимает готовый текст и предложения, а не сущность: он не знает ни про
 * занятия, ни про сочинения (иначе появился бы цикл модулей).
 *
 * Контракт для обоих источников одинаковый (`LexemeCandidatesResult`): тот же
 * диалог предпросмотра на фронте, сохранение по одному `POST /api/lexemes`.
 */

/**
 * Схема ответа модели — **строгая по смыслу, мягкая по форме**.
 *
 * Как в дистилляции ошибок (`errors/distill.service.ts`): всё неописанное
 * отбрасывается, отсутствующие поля не ломают разбор (free-модели часто
 * отвечают частично или под другим именем массива). Мусор, пустые строки,
 * дубли и выдуманные контексты чистит пост-обработка ниже — иначе «почти
 * правильный» ответ пропадал бы целиком.
 */
const extractionResponseSchema = z.object({
  items: z
    .array(
      z.object({
        text: z.string().optional(),
        translation: z.string().optional(),
        context: z.string().optional(),
      }),
    )
    .optional(),
  // Некоторые модели вместо `items` отвечают `words`/`candidates` — принимаем
  // все три имени, дальше это один и тот же разбор.
  words: z
    .array(
      z.object({
        text: z.string().optional(),
        translation: z.string().optional(),
        context: z.string().optional(),
      }),
    )
    .optional(),
  candidates: z
    .array(
      z.object({
        text: z.string().optional(),
        translation: z.string().optional(),
        context: z.string().optional(),
      }),
    )
    .optional(),
});

type ExtractionResponse = z.infer<typeof extractionResponseSchema>;

/** Почему предпросмотр пуст — показывается в диалоге вместо списка. */
export type LexemeCandidatesEmptyReason = 'no_messages' | 'nothing_found';

/** Кандидат в словарь — то, что видит предпросмотр. */
export interface LexemeCandidate {
  /** Слово или чанк 2–4 слова в начальной форме. */
  text: string;
  /** Перевод по контексту источника (может правиться на клиенте). */
  translation: string;
  /** **Реальное** предложение источника, где встретился кандидат. */
  context: string;
  /** `true` — такое слово уже есть в словаре (ручное, живое). */
  exists: boolean;
  /** `true` — слово было в словаре и мягко удалено: «вернуть». */
  deleted: boolean;
}

/** Ответ `POST /api/sessions/:id/lexeme-candidates` и `/api/essays/:id/lexeme-candidates`. */
export interface LexemeCandidatesResult {
  candidates: LexemeCandidate[];
  /** `null` — кандидаты есть; иначе причина пустого списка. */
  emptyReason: LexemeCandidatesEmptyReason | null;
}

/** Кандидат после пост-обработки: контекст уже проверен по тексту. */
export interface CleanCandidate {
  text: string;
  translation: string;
  context: string;
}

/** Что дали модели: источник (для промпта и лога), текст и его предложения. */
export interface LexemeCandidatesInput {
  /** Откуда текст: занятие (`session`) или сочинение (`essay`). */
  source: ExtractionSource;
  /** Текст, который видит модель (диалог занятия или текст сочинения). */
  text: string;
  /** Реальные предложения источника — из них берётся контекст кандидата. */
  sentences: string[];
  /** Метка для лога без текста владельца: `занятия #12`, `сочинения #3`. */
  label: string;
}

/**
 * Коды шлюза → HTTP-статус и человеческий текст.
 *
 * Тексты попадают в диалог как есть (`UAlert` + «Повторить»), поэтому без
 * кодов провайдера и стектрейсов: `DESIGN.md` §5 — на экране текст для человека.
 * 503 — модель недоступна, 429 — дневной лимит, 502 — ответ не разобрался.
 */
const EXTRACTION_LLM_ERRORS: Record<string, { status: number; message: string }> = {
  llm_budget_exceeded: {
    status: 429,
    message:
      'Дневной лимит токенов исчерпан — слова вернутся завтра. Сам текст не пострадал.',
  },
  llm_unavailable: {
    status: 503,
    message: 'Модель сейчас не отвечает. Попробуйте ещё раз через минуту.',
  },
  llm_model_unavailable: {
    status: 503,
    message: 'Выбранная модель недоступна. Повторите — сервер попробует другую.',
  },
  llm_invalid_json: {
    status: 502,
    message: 'Модель ответила не по формату. Попробуйте ещё раз.',
  },
  llm_paid_model_forbidden: {
    status: 503,
    message: 'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  },
};

/** Сколько символов технической причины отдаём в поле `details` (как в чате). */
const ERROR_DETAILS_MAX = 200;

/** Схлопнуть переносы и двойные пробелы. */
function flatten(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Привести текст кандидата к виду словаря: без обрамляющих кавычек, маркеров
 * списка и висящей пунктуации.
 *
 * Имена собственные и аббревиатуры сохраняют регистр: «Netflix» не должен
 * превратиться в «netflix» — модель просили строчные буквы, но переучивать её
 * пост-обработкой не нужно.
 */
export function normalizeCandidateText(value: unknown): string {
  return flatten(value)
    .replace(/^[\s"'«»“”`*•\-–—]+/, '')
    .replace(/[\s"'«»“”`*]+$/, '')
    .replace(/[.,;:!?]+$/, '')
    .trim();
}

/** Обрезка по лимиту без разрыва посреди слова (мусор приводится к строке). */
function trimToWord(text: unknown, limit: number): string {
  const value = flatten(text);
  if (value.length <= limit) return value;

  const cut = value.slice(0, Math.max(0, limit - 1));
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > limit / 2 ? cut.slice(0, lastSpace) : cut;
  return `${base.trimEnd()}…`;
}

/**
 * Перевод в вид «для словаря»: без маркеров списка по краям и висящей точки.
 *
 * Модель любит отвечать «— с нетерпением ждать.» — в карточке эта пунктуация
 * лишняя: перевод читается как значение слова, а не как предложение.
 */
function normalizeTranslation(value: unknown): string {
  return trimToWord(value, EXTRACT_TRANSLATION_MAX)
    .replace(/^[\s—–\-•*]+/, '')
    .replace(/[\s.;,]+$/, '')
    .trim();
}

/** Сколько слов в кандидате (чанк — до 4). */
function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/**
 * Годится ли текст в словарь: латиница есть, слов 1–4, длина в пределах колонки.
 *
 * Длиннее 120 символов — это уже предложение, а не слово и не чанк: такие
 * кандидаты отбрасываются, а не обрезаются (обрезанное предложение в словаре
 * бесполезно и не найдётся в тексте при проверке контекста).
 */
export function isUsableCandidateText(text: string): boolean {
  if (!text) return false;
  if (text.length > EXTRACT_TEXT_MAX) return false;
  if (wordCount(text) > EXTRACT_CHUNK_WORDS_MAX) return false;
  return /[a-z]/i.test(text);
}

/**
 * Разбить текст реплик (или сочинения) на предложения — база для поиска контекста.
 *
 * Реплики в занятии короткие и часто без точки («how do I say look forward to»),
 * а сочинение — обычный текст; и там, и там предложением считается целая строка,
 * если в ней нет знаков конца: контекст важнее грамматической строгости.
 */
export function dialogueSentences(messages: ExtractionMessage[]): string[] {
  const sentences: string[] = [];

  for (const message of messages) {
    for (const line of String(message?.content ?? '').split(/\n+/)) {
      const flat = flatten(line);
      if (!flat) continue;
      for (const part of flat.match(/[^.!?…]+[.!?…]*/g) ?? []) {
        const sentence = part.trim();
        if (sentence) sentences.push(sentence);
      }
    }
  }

  return sentences;
}

/**
 * Найти предложение источника, где встретился кандидат.
 *
 * Сначала точное вхождение без регистра. Если не нашлось (модель вернула чанк в
 * другой форме: «look forward to» при «looking forward to» в тексте) — берём
 * предложение с самым длинным словом чанка: это всё равно **реальное**
 * предложение владельца, а не пример из головы модели. Ничего не нашли —
 * `null`, кандидат отбрасывается: придуманный контекст хуже, чем отсутствие слова.
 */
export function findCandidateContext(text: string, sentences: string[]): string | null {
  const key = text.toLowerCase();
  if (!key) return null;

  for (const sentence of sentences) {
    if (sentence.toLowerCase().includes(key)) {
      return trimToWord(sentence, EXTRACT_CONTEXT_MAX);
    }
  }

  const longest = key
    .split(/\s+/)
    .filter((word) => word.length >= 4)
    .sort((a, b) => b.length - a.length)[0];
  if (!longest) return null;

  for (const sentence of sentences) {
    if (sentence.toLowerCase().includes(longest)) {
      return trimToWord(sentence, EXTRACT_CONTEXT_MAX);
    }
  }

  return null;
}

/**
 * Пост-обработка ответа модели (те же правила, что у дистилляции ошибок):
 *  - пустой или не-английский текст → отбросить;
 *  - длиннее 120 символов или больше 4 слов → отбросить (это предложение);
 *  - пустой перевод → отбросить (без перевода слово в словарь не добавить);
 *  - контекст — только реальное предложение источника, иначе отбросить;
 *  - дубли по `lower(text)` → схлопнуть (первый остаётся: порядок модели — по
 *    полезности);
 *  - перевод и контекст обрезаются по 400, кандидатов не больше 10.
 *
 * Функция чистая (без БД и сети) — её удобно проверять отдельно.
 */
export function postProcessExtraction(
  response: ExtractionResponse,
  sentences: string[],
  limit = EXTRACT_CANDIDATES_MAX,
): { candidates: CleanCandidate[]; dropped: number } {
  const items = [
    ...(Array.isArray(response?.items) ? response.items : []),
    ...(Array.isArray(response?.words) ? response.words : []),
    ...(Array.isArray(response?.candidates) ? response.candidates : []),
  ];

  const byText = new Map<string, CleanCandidate>();
  let dropped = 0;

  for (const item of items) {
    const text = normalizeCandidateText(item?.text);
    if (!isUsableCandidateText(text)) {
      dropped += 1;
      continue;
    }

    const key = text.toLowerCase();
    // Перевод непустой — обязательное условие: спрашивать было бы нечего.
    const translation = normalizeTranslation(item?.translation);
    if (!translation) {
      dropped += 1;
      continue;
    }

    const context = findCandidateContext(text, sentences);
    if (!context) {
      dropped += 1;
      continue;
    }

    if (byText.has(key)) {
      dropped += 1;
      continue;
    }

    byText.set(key, { text, translation, context });
  }

  const candidates = [...byText.values()].slice(0, Math.max(1, limit));
  if (byText.size > candidates.length) dropped += byText.size - candidates.length;

  return { candidates, dropped };
}

/** Ошибка шлюза → HTTP-ответ с кодом и русским текстом (без стектрейса). */
export function extractionLlmError(code: string, details: string): HttpException {
  const mapped = EXTRACTION_LLM_ERRORS[code] ?? EXTRACTION_LLM_ERRORS.llm_unavailable;
  return new HttpException(
    {
      code,
      message: mapped.message,
      details: String(details ?? '').slice(0, ERROR_DETAILS_MAX),
    },
    mapped.status,
  );
}

/**
 * Извлечение лексики из текста владельца (`POST /api/sessions/:id/lexeme-candidates`,
 * `POST /api/essays/:id/lexeme-candidates`).
 *
 * Контракт:
 *  - отдаёт **кандидатов** — слова и чанки 2–4 слова с переводом и реальным
 *    предложением-контекстом;
 *  - **ничего не пишет в `lexemes`**: предпросмотр ничего не создаёт, сохранение
 *    делает клиент по одному `POST /api/lexemes` (там же дедупликация и карточки);
 *  - пишет только журнал `llm_calls` (`purpose: 'extract'` — это делает шлюз);
 *  - `exists`/`deleted` считает сервер по словарю (включая мягко удалённые):
 *    клиент не угадывает и не подсвечивает то, чего не знает;
 *  - «модель ничего не нашла» — не ошибка: `200` с пустым списком и причиной.
 *
 * Модель — «мозг программы» (`settings.llm.brain`): извлечение просит строгий
 * JSON, а модели без `response_format` «мозгом» быть не может. Если выбранную
 * модель сняли с производства (404 → `llm_model_unavailable`), повторяем один раз
 * на дефолтной модели каталога — это смена модели, а не ошибка извлечения.
 */
@Injectable()
export class LexemeCandidatesService {
  private readonly logger = new Logger(LexemeCandidatesService.name);

  constructor(
    @InjectRepository(LexemeEntity)
    private readonly lexemes: Repository<LexemeEntity>,
    private readonly llm: LlmService,
    private readonly profile: ProfileService,
    private readonly settings: SettingsService,
  ) {}

  /** Кандидаты в словарь из текста занятия или сочинения. */
  async extract(input: LexemeCandidatesInput): Promise<LexemeCandidatesResult> {
    const startedAt = Date.now();

    const text = String(input.text ?? '').trim();
    if (!text) return { candidates: [], emptyReason: 'no_messages' };

    const profile = await this.profile.get();
    const prompt = buildExtractionMessages(
      { level: profile.level, goals: profile.goals, methodNotes: profile.method?.notes },
      text,
      { source: input.source },
    );

    const response = await this.requestCandidates(prompt, input.label);
    const clean = postProcessExtraction(response, input.sentences);

    this.logger.log(
      `Извлечение лексики ${input.label}: source=${input.source} ` +
        `кандидатов=${clean.candidates.length} отброшено=${clean.dropped} ms=${Date.now() - startedAt}`,
    );

    if (clean.candidates.length === 0) {
      return { candidates: [], emptyReason: 'nothing_found' };
    }

    const flags = await this.lookupExisting(clean.candidates.map((item) => item.text));

    return {
      candidates: clean.candidates.map((item) => {
        const found = flags.get(item.text.toLowerCase());
        return {
          text: item.text,
          translation: item.translation,
          context: item.context,
          exists: Boolean(found?.exists),
          deleted: Boolean(found?.deleted),
        };
      }),
      emptyReason: null,
    };
  }

  /**
   * Один структурированный вызов модели с повтором на дефолтной модели каталога.
   *
   * Ошибки шлюза наружу отдаются HTTP-ответом: клиенту нужен код (`llm_unavailable`
   * и т.п.), чтобы показать русский текст и «Повторить».
   */
  private async requestCandidates(
    prompt: ReturnType<typeof buildExtractionMessages>,
    label: string,
  ): Promise<ExtractionResponse> {
    const brain = (await this.settings.getLlm()).brain;
    const models: string[] = brain ? [brain] : [];

    let lastCode = 'llm_unavailable';
    let lastMessage = 'Модель не ответила';

    for (let attempt = 0; attempt < Math.max(models.length, 1); attempt += 1) {
      const model = models[attempt];

      const result = await this.llm.json({
        schema: extractionResponseSchema,
        messages: prompt,
        temperature: EXTRACT_TEMPERATURE,
        maxTokens: EXTRACT_MAX_TOKENS,
        purpose: 'extract',
        ...(model ? { model } : {}),
      });

      if (result.ok === true) return result.data;

      lastCode = result.code;
      lastMessage = result.message;

      if (result.code === 'llm_model_unavailable' && model) {
        const next = fallbackModel('brain', model);
        if (!models.includes(next)) {
          models.push(next);
          this.logger.warn(
            `Извлечение лексики ${label}: модель ${model} недоступна — повторяю на ${next}`,
          );
          continue;
        }
      }

      break;
    }

    this.logger.warn(
      `Извлечение лексики ${label}: status=error code=${lastCode} (текст владельца в лог не пишем)`,
    );
    throw extractionLlmError(lastCode, lastMessage);
  }

  /**
   * Отметки «уже есть» / «было удалено» по словарю.
   *
   * Считаем только **ручные** слова (`source_book_id IS NULL`): `POST /api/lexemes`
   * без книги дедуплицирует именно по ним, а книжное слово с тем же текстом
   * ручному не мешает. Иначе клиент выключил бы чекбокс у слова, которое
   * спокойно добавилось бы.
   */
  private async lookupExisting(
    texts: string[],
  ): Promise<Map<string, { exists: boolean; deleted: boolean }>> {
    const keys = [...new Set(texts.map((text) => text.toLowerCase()))];
    if (keys.length === 0) return new Map();

    const rows = await this.lexemes
      .createQueryBuilder('l')
      .withDeleted()
      .where('l.source_book_id IS NULL')
      .andWhere('LOWER(l.text) IN (:...keys)', { keys })
      .orderBy('l.id', 'DESC')
      .getMany();

    const flags = new Map<string, { exists: boolean; deleted: boolean }>();
    for (const row of rows) {
      const key = String(row.text).toLowerCase();
      const current = flags.get(key) ?? { exists: false, deleted: false };
      if (row.deletedAt) current.deleted = true;
      else current.exists = true;
      flags.set(key, current);
    }

    // Живая строка важнее удалённой: «уже есть» показывается вместо «вернуть».
    for (const value of flags.values()) {
      if (value.exists) value.deleted = false;
    }

    return flags;
  }
}
