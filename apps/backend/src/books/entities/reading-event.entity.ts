import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { BookEntity } from './book.entity';

/**
 * Событие чтения (`reading_events`, этап 9) — лёгкий журнал дочитанных глав.
 *
 * Зачем таблица: `reading_progress` — **одна строка на книгу** (`chapterIndex`
 * перезаписывается), поэтому по ней нельзя понять, сколько глав человек
 * прочитал за день: история переходов теряется. Для «Плана» чтение — такой же
 * измеримый навык, как карточки или упражнения, и его вклад в интенсивность
 * считается из этого журнала (`planner/planner.intensity.ts`,
 * `READING_CHAPTER_POINTS`).
 *
 * Правила жизни строки:
 *  - пишет **только сервер** (`BooksService.saveProgress`) — в момент, когда
 *    `chapterIndex` уходит вперёд (переход к следующей главе);
 *  - скролл внутри главы и повторное сохранение того же `chapterIndex` — не
 *    событие: строка не появляется;
 *  - переход назад (вернуться к прошлой главе) — тоже не событие;
 *  - `created_at` — момент перехода (UTC, ставит БД): по нему «План» раскладывает
 *    главы по календарным дням (`date("created_at", 'localtime')`).
 *
 * `book_id` — с каскадным удалением: физическое удаление книги уносит её
 * события (мягкое удаление книги — нет, история чтения остаётся).
 */
@Entity('reading_events')
@Index('IDX_reading_events_created_at', ['createdAt'])
export class ReadingEventEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Книга, в которой дочитали главу. */
  @Column({ name: 'book_id', type: 'integer' })
  bookId: number;

  /** Номер дочитанной главы (с нуля) — тот, в который перешли вперёд. */
  @Column({ name: 'chapter_index', type: 'integer', default: 0 })
  chapterIndex: number;

  /** Когда зафиксировали переход (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;

  @ManyToOne(() => BookEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'book_id' })
  book: BookEntity;
}
