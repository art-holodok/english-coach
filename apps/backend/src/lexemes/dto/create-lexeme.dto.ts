import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';

/**
 * Тело `POST /api/lexemes` — слово из книги, сохранённое в словарь.
 *
 * `text` — нормализованный вид (без кавычек и знаков по краям), `context` —
 * предложение, в котором встретилось слово. `sourceOffset` — позиция выделения
 * в тексте главы: вместе с книгой, главой и словом она делает добавление
 * идемпотентным (повторный тап по тому же слову не создаёт дубликат).
 */
export class CreateLexemeDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'text должен быть строкой' })
  @MinLength(1, { message: 'text не может быть пустым' })
  @MaxLength(255, { message: 'text длиннее 255 символов — это уже не слово' })
  text: string;

  @IsOptional()
  @IsString({ message: 'translation должен быть строкой' })
  @MaxLength(4000, { message: 'translation слишком длинный' })
  translation?: string | null;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'context должен быть строкой' })
  @MinLength(1, { message: 'context не может быть пустым' })
  @MaxLength(1000, { message: 'context длиннее 1000 символов' })
  context: string;

  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'sourceBookId должен быть целым числом' })
  @Min(1, { message: 'sourceBookId должен быть положительным' })
  sourceBookId: number;

  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'sourceChapterIndex должен быть целым числом' })
  @Min(0, { message: 'sourceChapterIndex не может быть отрицательным' })
  sourceChapterIndex: number;

  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'sourceOffset должен быть целым числом' })
  @Min(0, { message: 'sourceOffset не может быть отрицательным' })
  sourceOffset: number;
}
