import { Transform } from 'class-transformer';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import { PLANNER_MODULES, type PlannerModule } from '../planner.intensity';

/**
 * Тело `POST /api/planner/time` — «я пробыл в модуле N секунд».
 *
 * Присылает клиент (`composables/useActivityTime.ts`): активное время видимой
 * вкладки пачками, не чаще одного запроса в ~30 секунд и на уходе со страницы.
 *
 * Границы жёсткие и с русскими сообщениями, потому что это единственная ручка,
 * куда клиент пишет числа напрямую:
 *   - `module` — только из фиксированного списка (`cards|exercises|essays|chat|drills|reading`):
 *     список — ось недельного графика и микса, чужой модуль там некуда положить;
 *   - `seconds` — целое 1..3600. Ноль и отрицательное — мусор (столько не
 *     «пробыли»); больше часа за один запрос — уже не пачка, а забытый таймер:
 *     сервер не должен верить, что вкладка была активна 8 часов подряд. Клиент
 *     шлёт не больше 1800 с (свой потолок буфера), так что 3600 — с запасом.
 */
export class AddTimeDto {
  @IsIn([...PLANNER_MODULES], {
    message: 'module должен быть одним из: cards, exercises, essays, chat, drills, reading',
  })
  module: PlannerModule;

  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'seconds должен быть целым числом секунд' })
  @Min(1, { message: 'seconds не может быть меньше 1' })
  @Max(3600, { message: 'seconds не может быть больше 3600 — отправляйте время пачками' })
  seconds: number;
}
