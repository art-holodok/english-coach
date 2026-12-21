import { Transform, Type } from 'class-transformer';
import { IsInt, IsObject, IsOptional, Max, Min, ValidateNested } from 'class-validator';
import {
  PLANNER_DAILY_INTENSITY_MAX,
  PLANNER_DAILY_INTENSITY_MIN,
} from '../../settings/settings.service';

/**
 * Доли разделов в цели (`planner.mix`), проценты.
 *
 * Проверяются здесь только форма и границы каждого числа (целое 0..100);
 * сумму проверяет `PlannerService.updateGoal` — она считается по **итоговому**
 * миксу (присланное поверх сохранённого) и требует ровно `0` или `100`.
 */
export class PlannerMixDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'mix.cards должен быть целым числом процентов' })
  @Min(0, { message: 'mix.cards не может быть меньше 0' })
  @Max(100, { message: 'mix.cards не может быть больше 100' })
  cards?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'mix.exercises должен быть целым числом процентов' })
  @Min(0, { message: 'mix.exercises не может быть меньше 0' })
  @Max(100, { message: 'mix.exercises не может быть больше 100' })
  exercises?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'mix.essays должен быть целым числом процентов' })
  @Min(0, { message: 'mix.essays не может быть меньше 0' })
  @Max(100, { message: 'mix.essays не может быть больше 100' })
  essays?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'mix.chat должен быть целым числом процентов' })
  @Min(0, { message: 'mix.chat не может быть меньше 0' })
  @Max(100, { message: 'mix.chat не может быть больше 100' })
  chat?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'mix.reading должен быть целым числом процентов' })
  @Min(0, { message: 'mix.reading не может быть меньше 0' })
  @Max(100, { message: 'mix.reading не может быть больше 100' })
  reading?: number;
}

/**
 * Тело `PATCH /api/planner/goal` — цель «Плана».
 *
 * `dailyIntensity` — целое 0..500: `0` это «цель не задана» (владелец может
 * снять цель, а не только поставить). `mix` — пять долей 0..100; сумма либо
 * `0` (микс не задан), либо `100` — иначе `400` с русским сообщением.
 *
 * Патч частичный: можно прислать только `dailyIntensity` (микс останется как
 * был) — это то, что делает форма, когда владелец меняет только число.
 */
export class UpdatePlannerGoalDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'dailyIntensity должен быть целым числом баллов' })
  @Min(PLANNER_DAILY_INTENSITY_MIN, {
    message: `dailyIntensity не может быть меньше ${PLANNER_DAILY_INTENSITY_MIN}`,
  })
  @Max(PLANNER_DAILY_INTENSITY_MAX, {
    message: `dailyIntensity не может быть больше ${PLANNER_DAILY_INTENSITY_MAX}`,
  })
  dailyIntensity?: number;

  @IsOptional()
  @IsObject({
    message: 'mix должен быть объектом с долями cards, exercises, essays, chat, reading',
  })
  @ValidateNested()
  @Type(() => PlannerMixDto)
  mix?: PlannerMixDto;
}
