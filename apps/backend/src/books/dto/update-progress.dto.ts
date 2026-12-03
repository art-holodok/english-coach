import { Type } from 'class-transformer';
import { IsInt, IsNumber, Max, Min } from 'class-validator';

/**
 * Тело `PATCH /api/books/:id/progress` — позиция чтения.
 *
 * `chapterIndex` — номер главы с нуля, `charOffset` — смещение в символах
 * внутри главы (не пиксели: так позиция переносится между устройствами),
 * `percent` — прочитано, проценты (считает читалка, сервер только хранит).
 */
export class UpdateProgressDto {
  @Type(() => Number)
  @IsInt({ message: 'chapterIndex должен быть целым числом' })
  @Min(0, { message: 'chapterIndex не может быть отрицательным' })
  chapterIndex: number;

  @Type(() => Number)
  @IsInt({ message: 'charOffset должен быть целым числом' })
  @Min(0, { message: 'charOffset не может быть отрицательным' })
  charOffset: number;

  @Type(() => Number)
  @IsNumber({}, { message: 'percent должен быть числом' })
  @Min(0, { message: 'percent не может быть меньше 0' })
  @Max(100, { message: 'percent не может быть больше 100' })
  percent: number;
}
