import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Unique,
} from 'typeorm';

/**
 * Слово (или фраза) в словаре (`lexemes`) — первичный объект обучения (D20).
 *
 * Откуда берётся:
 *  - из читалки (`reader_word_lookup`) — у слова есть книга, глава и смещение в
 *    тексте главы, поэтому `source_book_id` заполнен;
 *  - из раздела «Словарь» (`cards_intake_and_list`, ручной ввод) — книги нет,
 *    `source_book_id = NULL`, всю тройку `source_*` сервис ставит в `NULL`/0.
 *
 * `context` — **предложение**, в котором встретилось слово (не абзац и не вся
 * глава): по нему потом строятся упражнения и повторение «в контексте».
 *
 * Уникальность книжного источника — `(sourceBookId, sourceChapterIndex,
 * sourceOffset, text)`: повторный тап по тому же слову в том же месте не создаёт
 * второй строки (ответ 200 с существующей записью), а то же слово в другом месте —
 * создаёт (разный контекст). У ручных слов источника нет, поэтому их уникальность
 * держит сервис (`LOWER(text)` среди строк с `source_book_id IS NULL`) и частичный
 * индекс `UQ_lexemes_manual_text` из миграции `AddLexemeManualSource` —
 * NULL в обычном unique-ключе не конфликтует, иначе ручные слова не добавились бы.
 *
 * Удаление — мягкое (`deletedAt`): случайное «удалить» не убивает историю, а
 * статистика по словам остаётся связной. Вместе со словом мягко удаляются его
 * карточки (`CardsService.removeForLexeme`), поэтому они уходят из очереди и
 * счётчиков.
 *
 * `status` — историческое поле-заглушка (всегда `new`). Статус изучения
 * (`new | learning | mature`) вычисляется из карточек в `LexemesService`, а не
 * дублируется здесь: единственный источник правды о прогрессе — `cards`/`reviews`.
 */
@Entity('lexemes')
@Unique('UQ_lexemes_source', ['sourceBookId', 'sourceChapterIndex', 'sourceOffset', 'text'])
export class LexemeEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Слово или фраза в нормализованном виде (`wield`, `look forward to`). */
  @Column({ type: 'varchar', length: 255 })
  text: string;

  /**
   * Перевод — компактный текст (русские значения без HTML). У книжных слов
   * может отсутствовать (слово не нашлось в словаре); ручной ввод без перевода
   * не создаётся — спрашивать было бы нечего.
   */
  @Column({ type: 'text', nullable: true })
  translation: string | null;

  /** Предложение, в котором встретилось слово (ручное слово — необязательно). */
  @Column({ type: 'text' })
  context: string;

  /** Книга-источник; `NULL` — слово добавлено вручную (книги за ним нет). */
  @Column({ name: 'source_book_id', type: 'integer', nullable: true })
  sourceBookId: number | null;

  /** Номер главы в книге (с нуля). У ручных слов — 0. */
  @Column({ name: 'source_chapter_index', type: 'integer', default: 0 })
  sourceChapterIndex: number;

  /** Смещение выделения в тексте главы, в символах. У ручных слов — 0. */
  @Column({ name: 'source_offset', type: 'integer', default: 0 })
  sourceOffset: number;

  /** Заглушка: статус изучения считается из `cards` (см. шапку файла). */
  @Column({ type: 'varchar', length: 16, default: 'new' })
  status: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  /** Мягкое удаление: строка остаётся в БД, но в списках её нет. */
  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deletedAt: Date | null;
}
