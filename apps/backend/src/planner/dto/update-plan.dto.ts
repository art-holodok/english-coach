import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateNested } from 'class-validator';
import {
  PLAN_KINDS,
  PLAN_MINUTES_MAX,
  PLAN_MINUTES_MIN,
  PLAN_SKILL_MAX,
  PLAN_SKILL_MIN,
  PLAN_TARGET_LEVELS,
} from '../planner.plan';

/**
 * Приоритеты навыков (`plan.skills`): шесть целых `0..10`.
 *
 * Проверяется здесь только форма и границы каждого числа; слияние с
 * сохранёнными (патч **частичный**: можно прислать один навык) делает
 * `PlannerService.updatePlan`. `0` — «не сейчас», `10` — «очень хочу»: шкала
 * намерений, а не баллы интенсивности (D35).
 */
export class PlanSkillsDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'skills.vocabulary должен быть целым числом от 0 до 10' })
  @Min(PLAN_SKILL_MIN, { message: `skills.vocabulary не может быть меньше ${PLAN_SKILL_MIN}` })
  @Max(PLAN_SKILL_MAX, { message: `skills.vocabulary не может быть больше ${PLAN_SKILL_MAX}` })
  vocabulary?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'skills.grammar должен быть целым числом от 0 до 10' })
  @Min(PLAN_SKILL_MIN, { message: `skills.grammar не может быть меньше ${PLAN_SKILL_MIN}` })
  @Max(PLAN_SKILL_MAX, { message: `skills.grammar не может быть больше ${PLAN_SKILL_MAX}` })
  grammar?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'skills.speaking должен быть целым числом от 0 до 10' })
  @Min(PLAN_SKILL_MIN, { message: `skills.speaking не может быть меньше ${PLAN_SKILL_MIN}` })
  @Max(PLAN_SKILL_MAX, { message: `skills.speaking не может быть больше ${PLAN_SKILL_MAX}` })
  speaking?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'skills.writing должен быть целым числом от 0 до 10' })
  @Min(PLAN_SKILL_MIN, { message: `skills.writing не может быть меньше ${PLAN_SKILL_MIN}` })
  @Max(PLAN_SKILL_MAX, { message: `skills.writing не может быть больше ${PLAN_SKILL_MAX}` })
  writing?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'skills.reading должен быть целым числом от 0 до 10' })
  @Min(PLAN_SKILL_MIN, { message: `skills.reading не может быть меньше ${PLAN_SKILL_MIN}` })
  @Max(PLAN_SKILL_MAX, { message: `skills.reading не может быть больше ${PLAN_SKILL_MAX}` })
  reading?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'skills.listening должен быть целым числом от 0 до 10' })
  @Min(PLAN_SKILL_MIN, { message: `skills.listening не может быть меньше ${PLAN_SKILL_MIN}` })
  @Max(PLAN_SKILL_MAX, { message: `skills.listening не может быть больше ${PLAN_SKILL_MAX}` })
  listening?: number;
}

/**
 * Тело `PATCH /api/planner/plan` — ответы анкеты «зачем вы учите язык».
 *
 * Патч **частичный**: присланные поля накладываются на сохранённые
 * (`PlannerService.updatePlan`), остальные не меняются. `null` — осознанное
 * «стёр ответ»: анкету можно пройти заново, и `kind: null` возвращает дефолт
 * (`kind: null`, нулевые приоритеты), при котором ни строки в промпте
 * репетитора, ни кнопки «Предложить план» нет.
 *
 * Здесь проверяется только **форма и границы** каждого поля:
 *   - `kind` — `maintain` (поддерживать уровень) или `level_up` (поднять);
 *   - `targetLevel` — ступень `CEFR_LADDER` (A1…C2); «только при `level_up`»
 *     проверяет сервис — это правило про **сочетание** полей, а не про одно
 *     значение (после наложения патча);
 *   - `deadline` — дата `YYYY-MM-DD`; «строго в будущем» — тоже сервис (нужен
 *     сегодняшний день сервера по часам БД, как у агрегатов «Плана»);
 *   - `minutesPerDay` — целое 5..480: пять минут — честный минимум «сесть за
 *     язык», восемь часов — потолок, дальше это уже не план, а опечатка;
 *   - `skills` — приоритеты шести навыков, каждое целое `0..10` (частично: можно
 *     прислать один навык, остальные останутся как были).
 *
 * Прежний `focus` (`speaking`/`grammar`/`both`) убран совсем (D35): его место
 * заняла шкала приоритетов, а `whitelist` в `ValidationPipe` отбросит лишнее
 * поле (или `400`, если прислать `focus` без остальных полей — валидация упадёт
 * на пустом теле). `proposed` через эту ручку **не правится**: предложение
 * пишет только `POST /api/planner/plan/propose`.
 */
export class UpdatePlannerPlanDto {
  @IsOptional()
  @IsIn([...PLAN_KINDS], {
    message: 'kind должен быть «maintain» (поддерживать уровень) или «level_up» (поднять уровень)',
  })
  kind?: 'maintain' | 'level_up' | null;

  @IsOptional()
  @IsIn([...PLAN_TARGET_LEVELS], {
    message: `targetLevel должен быть ступенью CEFR: ${PLAN_TARGET_LEVELS.join(', ')}`,
  })
  targetLevel?: string | null;

  @IsOptional()
  @IsString({ message: 'deadline должен быть датой в формате YYYY-MM-DD' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'deadline должен быть датой в формате YYYY-MM-DD (например, 2026-03-15)',
  })
  deadline?: string | null;

  @IsOptional()
  @Transform(({ value }) => (value === null || value === '' ? null : Number(value)))
  @IsInt({ message: 'minutesPerDay должен быть целым числом минут' })
  @Min(PLAN_MINUTES_MIN, { message: `minutesPerDay не может быть меньше ${PLAN_MINUTES_MIN}` })
  @Max(PLAN_MINUTES_MAX, { message: `minutesPerDay не может быть больше ${PLAN_MINUTES_MAX}` })
  minutesPerDay?: number | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => PlanSkillsDto)
  skills?: PlanSkillsDto | null;
}
