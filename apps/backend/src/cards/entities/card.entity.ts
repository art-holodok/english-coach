import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Index,
  Unique,
} from 'typeorm';

/**
 * Карточка повторения (`cards`) — **производная** от лексемы (D20).
 *
 * Одна лексема даёт две карточки: `word_tr` (лицо — слово/чанк, оборот —
 * перевод + предложение-контекст) и `tr_word` (лицо — перевод, оборот — слово).
 * Карточки руками не правятся: меняется либо лексема (перевод, контекст), либо
 * методика генерации. FSRS-состояние живёт здесь, в `srs_json`.
 *
 * `srs_json` — снимок карточки планировщика `ts-fsrs` целиком (стабильность,
 * сложность, шаг обучения, `dueAt`, `lastReviewAt`). Даты внутри JSON — строки
 * (так их пишет `JSON.stringify`); при чтении восстанавливаются в `Date`, иначе
 * FSRS посчитает интервалы от `NaN` (см. `cards.srs.ts`).
 * `due_at`/`state` — проекция того же снимка в колонки: по ним строятся выборки
 * (очередь, счётчики), чтобы не разбирать JSON всех карточек в памяти.
 *
 * `(lexeme_id, direction)` уникальны: идемпотентный `ensureForLexeme` не создаёт
 * второй такой же карточки.
 */
@Entity('cards')
@Unique('UQ_cards_lexeme_direction', ['lexemeId', 'direction'])
@Index('IDX_cards_due_at', ['dueAt'])
export class CardEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Лексема-источник (карточка живёт, пока жива лексема). */
  @Index('IDX_cards_lexeme_id')
  @Column({ name: 'lexeme_id', type: 'integer' })
  lexemeId: number;

  /** Направление: `word_tr` (слово → перевод) или `tr_word` (перевод → слово). */
  @Column({ type: 'varchar', length: 16 })
  direction: string;

  /** Колода. Пока одна — `default`; деки/теги появятся отдельной задачей. */
  @Column({ type: 'varchar', length: 32, default: 'default' })
  deck: string;

  /** Снимок карточки `ts-fsrs` (JSON-строка, даты — ISO-строки). */
  @Column({ name: 'srs_json', type: 'text', nullable: true })
  srsJson: string | null;

  /** Когда карточку показывать снова (UTC-момент). Для новой — момент создания. */
  @Column({ name: 'due_at', type: 'datetime', nullable: true })
  dueAt: Date | null;

  /** Состояние FSRS словами: `new` | `learning` | `review` | `relearning`. */
  @Column({ type: 'varchar', length: 16, default: 'new' })
  state: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  /** Мягкое удаление: карточка пропадает из очереди, история повторений остаётся. */
  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deletedAt: Date | null;
}
