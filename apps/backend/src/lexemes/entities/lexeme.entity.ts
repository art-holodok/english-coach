import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Unique,
} from 'typeorm';

/**
 * Слово (или фраза), сохранённое из книги (`lexemes`).
 *
 * Зачем таблица уже сейчас: слово, добавленное в читалке, должно где-то жить,
 * чтобы потом работать в упражнениях, сочинениях и карточках (этап 3). Решение
 * владельца (D20) — один словарь на всё приложение, а не второй рядом с
 * карточками: FSRS-состояние появится в `cards` и сошлётся на `lexemes`
 * (`card.lexemeId`), поэтому схему это не сломает.
 *
 * `context` — **предложение**, в котором встретилось слово (не абзац и не вся
 * глава): по нему потом строятся упражнения и повторение «в контексте».
 * Читалка определяет его сама из текста главы.
 *
 * `(sourceBookId, sourceChapterIndex, sourceOffset, text)` — уникальны: повторный
 * тап по тому же слову в том же месте не создаёт второй строки (ответ 200 с
 * существующей записью), а то же слово в другом месте — создаёт (разный контекст).
 *
 * Удаление — мягкое (`deletedAt`): случайное «удалить» не убивает историю, а
 * статистика по словам остаётся связной.
 */
@Entity('lexemes')
@Unique('UQ_lexemes_source', ['sourceBookId', 'sourceChapterIndex', 'sourceOffset', 'text'])
export class LexemeEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Слово или фраза в нормализованном виде (`wield`, `advocacy group`). */
  @Column({ type: 'varchar', length: 255 })
  text: string;

  /**
   * Перевод на момент добавления — компактный текст из статьи словаря
   * (русские значения без HTML, до ~300 символов); может отсутствовать.
   */
  @Column({ type: 'text', nullable: true })
  translation: string | null;

  /** Предложение, в котором встретилось слово (до ~400 символов). */
  @Column({ type: 'text' })
  context: string;

  /** Книга-источник (проверяется на существование и неудалённость). */
  @Column({ name: 'source_book_id', type: 'integer' })
  sourceBookId: number;

  /** Номер главы в книге (с нуля). */
  @Column({ name: 'source_chapter_index', type: 'integer', default: 0 })
  sourceChapterIndex: number;

  /** Смещение выделения в тексте главы, в символах. */
  @Column({ name: 'source_offset', type: 'integer', default: 0 })
  sourceOffset: number;

  /** Состояние изучения: `new` по умолчанию (дальше — этап 3, карточки). */
  @Column({ type: 'varchar', length: 16, default: 'new' })
  status: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  /** Мягкое удаление: строка остаётся в БД, но в списках её нет. */
  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deletedAt: Date | null;
}
