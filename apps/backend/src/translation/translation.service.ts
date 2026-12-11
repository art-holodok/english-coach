import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { Repository } from 'typeorm';
import { DEFAULT_CHAT_MODEL, fallbackModel } from '../llm/llm-catalog';
import { LlmService } from '../llm/llm.service';
import { SettingsService } from '../settings/settings.service';
import { TranslateDto, type TranslationKind } from './dto/translate.dto';
import { TranslationEntity } from './entities/translation.entity';
import {
  buildTranslationMessages,
  normalizeTranslationSource,
  postProcessTranslation,
  translationKindLabel,
  translationMaxTokens,
} from './translation.prompt';

/** Ответ `POST /api/translate`. */
export interface TranslationResponse {
  /** Перевод простым текстом (без markdown-оберток). */
  translation: string;
  /** `true` — перевод взят из кэша `translations`, токены не тратились. */
  cached: boolean;
  /** Модель, которая перевела (или перевела раньше и лежит в кэше). */
  model: string;
}

/** Сколько символов технической причины отдаём в поле `details` (как в чате). */
const ERROR_DETAILS_MAX = 200;

/**
 * Коды шлюза → HTTP-статус и человеческий текст.
 *
 * Тексты попадают в поповер/под абзац как есть (`UAlert` + «Повторить»),
 * поэтому без кодов провайдера и стектрейсов (`DESIGN.md` §5). 503 — модель
 * недоступна, 429 — дневной лимит, 502 — пустой/битый ответ модели.
 */
const TRANSLATION_LLM_ERRORS: Record<string, { status: number; message: string }> = {
  llm_budget_exceeded: {
    status: HttpStatus.TOO_MANY_REQUESTS,
    message: 'На сегодня лимит токенов исчерпан — перевод вернётся завтра. Чтение и словарь работают.',
  },
  llm_unavailable: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message: 'Модель сейчас не отвечает. Попробуйте ещё раз через минуту.',
  },
  llm_model_unavailable: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message: 'Выбранная модель недоступна. Повторите — сервер попробует другую.',
  },
  llm_invalid_json: {
    status: HttpStatus.BAD_GATEWAY,
    message: 'Модель вернула пустой перевод. Попробуйте ещё раз.',
  },
  llm_paid_model_forbidden: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message: 'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  },
  llm_aborted: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message: 'Перевод отменён. Попробуйте ещё раз.',
  },
};

/** Ошибка перевода в формате API `{ code, message, details }` (без стектрейса). */
function translationError(code: string, details: string): HttpException {
  const mapped = TRANSLATION_LLM_ERRORS[code] ?? TRANSLATION_LLM_ERRORS.llm_unavailable;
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
 * Перевод предложения и абзаца через свой LLM-шлюз (`POST /api/translate`).
 *
 * Порядок работы:
 *  1. нормализуем текст и считаем ключ кэша `sha256(kind + text + model)`;
 *  2. **сначала кэш** — попадание отдаётся как `cached: true` без вызова модели
 *     (повторный перевод того же абзаца не тратит дневной лимит токенов);
 *  3. иначе — вызов шлюза моделью общения (`settings.llm.chat`): перевод ответа
 *     не требует JSON, нужна скорость. Выбранную модель могли снять с
 *     производства — тогда `logger.warn` и **один** повтор на дефолтной модели
 *     каталога (`fallbackModel('chat', …)`), как в чате и дистилляции;
 *  4. ответ чистится пост-обработкой (markdown/кавычки/пустое → `llm_invalid_json`)
 *     и записывается в кэш.
 *
 * Журнал расхода пишет шлюз (`purpose: 'translate'`, `llm_calls`): здесь только
 * строки лога о подмене модели и попадании в кэш.
 */
@Injectable()
export class TranslationService {
  private readonly logger = new Logger(TranslationService.name);

  constructor(
    @InjectRepository(TranslationEntity)
    private readonly translations: Repository<TranslationEntity>,
    private readonly llm: LlmService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Перевести фрагмент (или отдать готовый перевод из кэша).
   *
   * `kind` и `text` уже проверены DTO (`400` на пустое/длинное/неизвестный вид).
   */
  async translate(dto: TranslateDto): Promise<TranslationResponse> {
    const kind: TranslationKind = dto.kind;
    const source = normalizeTranslationSource(dto.text);
    if (!source) {
      throw new HttpException(
        { code: 'translation_empty', message: 'Нечего переводить: текст пуст' },
        HttpStatus.BAD_REQUEST,
      );
    }

    // Модель общения: перевод — это текст, а не строгий JSON, поэтому берём ту,
    // что отвечает быстрее. Пустое значение (старые настройки) — дефолт каталога.
    const model = (await this.settings.getLlm()).chat || DEFAULT_CHAT_MODEL;
    const hash = translationHash(kind, source, model);

    const cached = await this.findCached(hash);
    if (cached) {
      this.logger.log(`Перевод ${translationKindLabel(kind)}: кэш model=${cached.model} chars=${source.length}`);
      return { translation: cached.translation, cached: true, model: cached.model };
    }

    const result = await this.translateWithModel(source, kind, model);
    await this.save({ hash, kind, text: source, translation: result.translation, model: result.model });

    this.logger.log(
      `Перевод ${translationKindLabel(kind)}: model=${result.model} chars=${source.length} cached=false`,
    );

    // `cached: false` — перевод свежий (кэш на клиенте поставит сам клиент).
    return { translation: result.translation, cached: false, model: result.model };
  }

  // ---------------------------------------------------------------------------
  // Внутреннее
  // ---------------------------------------------------------------------------

  /**
   * Кэш: `null` — не нашли (или таблицы ещё нет — тогда просто переводим заново).
   *
   * Ошибка чтения кэша не должна ломать перевод: кэш — оптимизация, а не
   * источник правды. Поэтому `try/catch` с предупреждением в лог.
   */
  private async findCached(hash: string): Promise<TranslationEntity | null> {
    try {
      return await this.translations.findOne({ where: { hash } });
    } catch (error: any) {
      this.logger.warn(`Перевод: кэш не прочитался: ${error?.message ?? error}`);
      return null;
    }
  }

  /** Запись в кэш. Ошибка записи перевод не ломает — он уже получен. */
  private async save(entry: {
    hash: string;
    kind: TranslationKind;
    text: string;
    translation: string;
    model: string;
  }): Promise<void> {
    try {
      await this.translations.insert(entry);
    } catch (error: any) {
      this.logger.warn(`Перевод: не удалось записать кэш: ${error?.message ?? error}`);
    }
  }

  /**
   * Вызов шлюза с одним повтором на дефолтной модели каталога.
   *
   * Повтор — только на `llm_model_unavailable` (модель сняли с производства,
   * HTTP 404): это не ошибка перевода, а смена модели. Остальные коды
   * (`llm_unavailable`, `llm_budget_exceeded`, ...) сразу уходят в API.
   */
  private async translateWithModel(
    source: string,
    kind: TranslationKind,
    model: string,
  ): Promise<{ translation: string; model: string }> {
    const models: string[] = [model];

    for (const attempt of models) {
      const result = await this.llm.chat({
        messages: buildTranslationMessages(source),
        model: attempt,
        temperature: 0,
        maxTokens: translationMaxTokens(source),
        purpose: 'translate',
      });

      if (result.ok === true) {
        const translation = postProcessTranslation(result.text);
        if (translation) return { translation, model: result.model };

        // Токены потрачены, а показать нечего: пустой ответ — это ошибка разбора.
        this.logger.warn(`Перевод ${translationKindLabel(kind)}: модель ${result.model} вернула пустой ответ`);
        throw translationError('llm_invalid_json', 'Пустой ответ модели');
      }

      if (result.code === 'llm_model_unavailable' && models.length < 2) {
        const next = fallbackModel('chat', attempt);
        this.logger.warn(
          `Перевод ${translationKindLabel(kind)}: модель ${attempt} недоступна (${result.code}) — повторяю на ${next}`,
        );
        models.push(next);
        continue;
      }

      throw translationError(result.code, result.message);
    }

    // Недостижимо: цикл либо вернёт перевод, либо бросит ошибку.
    throw translationError('llm_unavailable', 'Модель перевода не ответила');
  }
}

/**
 * Ключ кэша: `sha256(kind + text + model)`.
 *
 * Модель в ключе — не случайность: разные модели переводят по-разному, и после
 * смены модели в настройках старый перевод не должен выдаваться как новый.
 * `text` здесь — уже нормализованный (`normalizeTranslationSource`).
 */
export function translationHash(kind: TranslationKind, text: string, model: string): string {
  return createHash('sha256').update(kind + text + model, 'utf8').digest('hex');
}
