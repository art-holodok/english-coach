import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  type ValidationArguments,
} from 'class-validator';
import { isValidTtsSpeed, ttsSpeedMessage } from '../../speech/tts.validation';
import { isValidStopWords, stopWordsMessage } from '../../speech/stop-words.validation';

/**
 * Настройки повторения (`cards`).
 *
 * `newPerDay` — сколько новых карточек можно взять за календарный день.
 * 1..200: ноль в FSRS бессмыслен (новые не появятся никогда и это выглядит как
 * поломка), а больше 200 за день владелец всё равно не пройдёт.
 *
 * `productionPerDay` — сколько продуктивных карточек («своими словами», D26)
 * можно оценить за день, 0..50. Ноль здесь осмыслен: это «продукцию выключить»
 * (экономия квоты модели). Каждый такой ответ — вызов модели, поэтому без лимита
 * один вечер мог бы съесть дневную квоту занятий.
 */
export class CardsSettingsDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'newPerDay должен быть целым числом' })
  @Min(1, { message: 'newPerDay не может быть меньше 1' })
  @Max(200, { message: 'newPerDay не может быть больше 200' })
  newPerDay?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'productionPerDay должен быть целым числом' })
  @Min(0, { message: 'productionPerDay не может быть меньше 0' })
  @Max(50, { message: 'productionPerDay не может быть больше 50' })
  productionPerDay?: number;
}

/** `true`/`false` из JSON или формы (`1`/`0` тоже принимаем). */
const toBoolean = ({ value }: { value: unknown }) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (text === 'true' || text === '1' || text === 'on') return true;
    if (text === 'false' || text === '0' || text === 'off') return false;
  }
  return value;
};

/**
 * Настройки занятий (`chat`).
 *
 * `coaching` — тумблер «Разбор» / «Свободный разговор»: во втором режиме
 * промпт не получает «темы в фокусе» и правила коррекции (D29).
 */
export class ChatSettingsDto {
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'coaching должен быть true или false' })
  coaching?: boolean;
}

/**
 * Настройки моделей (`llm`): «мозг программы» и модель для общения.
 *
 * Здесь только форма (строки-id): проверку «модель из каталога», «только
 * бесплатная» и «у модели для основы есть строгий JSON» делает
 * `SettingsService.update`. Причина — коды ошибок: `class-validator` умеет
 * отдавать только общий 400, а платная модель обязана получить тот же
 * `llm_paid_model_forbidden`, что и у шлюза (`LlmClient.resolveModels`), иначе
 * экран не отличит «выбрали платную» от «опечатались в id».
 */
export class LlmSettingsDto {
  @IsOptional()
  @IsString({ message: 'brain должен быть строкой — id модели из каталога' })
  @MaxLength(128, { message: 'brain слишком длинный для id модели' })
  brain?: string;

  @IsOptional()
  @IsString({ message: 'chat должен быть строкой — id модели из каталога' })
  @MaxLength(128, { message: 'chat слишком длинный для id модели' })
  chat?: string;
}

/** Скорость речи: 0.7..1.3 с шагом 0.05 (та же проверка, что у TTS DTO). */
@ValidatorConstraint({ name: 'ttsSpeedSetting', async: false })
export class TtsSpeedSettingConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return isValidTtsSpeed(value);
  }

  defaultMessage(args: ValidationArguments): string {
    return ttsSpeedMessage(args.value);
  }
}

/** Стоп-слова: массив строк ≤20 фраз, каждая ≤40 символов (задача 12.3). */
@ValidatorConstraint({ name: 'stopWordsSetting', async: false })
export class StopWordsSettingConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return isValidStopWords(value);
  }

  defaultMessage(args: ValidationArguments): string {
    return stopWordsMessage(args.value);
  }
}

/**
 * Настройки голоса (`speech`): скорость озвучки ответов репетитора и стоп-слова
 * голосового режима (задача 12.3).
 *
 * `ttsSpeed` — 0.7..1.3 с шагом 0.05 (дефолт 1.0), общий для устройств:
 * уезжает в `POST /api/speech/tts` как `speed`. `stopWords` — список фраз
 * (≤20, каждая ≤40 символов; пустой список валиден), по которым голосовой
 * режим завершает реплику; по умолчанию — 8 русских/английских фраз. Отдельной
 * миграции не нужно — значения живут JSON-строкой в таблице `settings`.
 */
export class SpeechSettingsDto {
  // Не `@IsOptional()`: он пропускает и `null`, а `null` в скорости — не «поле не
  // прислали», а мусор (иначе в БД легло бы null и GET возвращал бы 1.0 не сразу).
  @ValidateIf((_object, value) => value !== undefined)
  @Validate(TtsSpeedSettingConstraint)
  ttsSpeed?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @Validate(StopWordsSettingConstraint)
  stopWords?: string[];
}

/**
 * Тело `PATCH /api/settings`.
 *
 * Принимаются только известные разделы и ключи (`ValidationPipe` с
 * `whitelist: true` выбрасывает незнакомые поля), поэтому случайный запрос не
 * заводит мусор в БД. Частичное обновление: можно прислать только `cards`.
 *
 * Раздела `drills` здесь нет намеренно: отметки «отработали тему сегодня» —
 * данные сервера, клиент их не правит. Каталога моделей (`llm.catalog`) тоже
 * нет: он приходит только в ответе и только на чтение.
 */
export class UpdateSettingsDto {
  @IsOptional()
  @IsObject({ message: 'cards должен быть объектом' })
  @ValidateNested()
  @Type(() => CardsSettingsDto)
  cards?: CardsSettingsDto;

  @IsOptional()
  @IsObject({ message: 'chat должен быть объектом' })
  @ValidateNested()
  @Type(() => ChatSettingsDto)
  chat?: ChatSettingsDto;

  @IsOptional()
  @IsObject({ message: 'llm должен быть объектом' })
  @ValidateNested()
  @Type(() => LlmSettingsDto)
  llm?: LlmSettingsDto;

  @IsOptional()
  @IsObject({ message: 'speech должен быть объектом' })
  @ValidateNested()
  @Type(() => SpeechSettingsDto)
  speech?: SpeechSettingsDto;
}
