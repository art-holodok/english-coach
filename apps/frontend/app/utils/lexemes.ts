/**
 * Типы словаря слов (`lexemes`) — общие для читалки и витрины.
 *
 * Повторяют ответы бэкенда (`apps/backend/src/lexemes/lexemes.service.ts`):
 * одно слово, сохранённое из книги, — одно предложение контекста и мягкое
 * удаление на сервере. Экрана словаря пока нет (он появится с карточками),
 * здесь только то, что нужно поповеру перевода.
 */

/** Состояние изучения слова: пока всегда `new` (карточки — этап 3). */
export type LexemeStatus = 'new';

/** Слово из книги. */
export interface Lexeme {
  id: number;
  /** Слово или фраза в нормализованном виде. */
  text: string;
  /**
   * Перевод на момент добавления — компактный текст: русские значения без HTML
   * (до ~300 символов); может отсутствовать.
   */
  translation: string | null;
  /** Предложение, в котором встретилось слово. */
  context: string;
  sourceBookId: number;
  sourceChapterIndex: number;
  sourceOffset: number;
  status: LexemeStatus;
  createdAt: string;
}

/** Ответ `GET /api/lexemes`. */
export interface LexemeList {
  items: Lexeme[];
  total: number;
}

/** Ключ слова в словаре: по нему поповер понимает, «уже добавлено» или нет. */
export function lexemeKey(text: string): string {
  return (text || '').trim().toLowerCase();
}
