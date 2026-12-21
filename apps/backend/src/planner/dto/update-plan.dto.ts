import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import {
  PLAN_FOCUSES,
  PLAN_KINDS,
  PLAN_MINUTES_MAX,
  PLAN_MINUTES_MIN,
  PLAN_TARGET_LEVELS,
} from '../planner.plan';

/**
 * Тело `PATCH /api/planner/plan` — ответы анкеты «зачем вы учите язык».
 *
 * Патч **частичный**: присланные поля накладываются на сохранённые
 * (`PlannerService.updatePlan`), остальные не меняются. `null` — осознанное
 * «стёр ответ»: анкету можно пройти заново, и `kind: null` возвращает дефолт
 * (`kind: null`, `focus: null`), при котором ни строки в промпте репетитора, ни
 * кнопки «Предложить план» нет.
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
 *   - `focus` — `speaking` | `grammar` | `both`.
 *
 * `proposed` через эту ручку **не правится**: `whitelist` в `ValidationPipe`
 * отбросит лишнее поле, а предложение пишет только `POST /api/planner/plan/propose`.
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
  @IsIn([...PLAN_FOCUSES], {
    message: 'focus должен быть одним из: speaking (говорение), grammar (грамматика), both (и то и другое)',
  })
  focus?: 'speaking' | 'grammar' | 'both' | null;
}
