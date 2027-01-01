/**
 * Типы библиотеки чтения — общие для страниц `/reading` и компонентов.
 *
 * Повторяют ответы бэкенда (`apps/backend/src/books/books.service.ts`). Держим их
 * в одном месте, чтобы карточка книги, читалка и витрина говорили на одном языке.
 */

import { pluralRu } from '~/utils/plural';

/** Элемент списка `GET /api/books`. */
export interface BookListItem {
  id: number;
  title: string;
  author: string;
  format: 'epub' | 'fb2';
  /** Число глав. */
  chapters: number;
  /** Прочитано, проценты 0–100. */
  percent: number;
  /** Текущая глава (для кнопки «Продолжить»). */
  chapterIndex: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * «2 главы», «1 глава», «5 глав» — согласованное число глав для карточки книги.
 *
 * Отдельной строкой в шаблоне это уже ломалось («2 глав»): правило то же, что у
 * остальных счётчиков (`utils/plural.ts`).
 */
export function chaptersLabel(count: number): string {
  return `${Math.trunc(count)} ${pluralRu(count, 'глава', 'главы', 'глав')}`;
}

/** Ссылка на главу в оглавлении (без тела). */
export interface ChapterRef {
  index: number;
  title: string;
}

/** Позиция чтения. */
export interface ReadingProgress {
  chapterIndex: number;
  charOffset: number;
  percent: number;
  updatedAt: string | null;
}

/** Ответ `GET /api/books/:id` — метаданные, оглавление, прогресс. */
export interface BookDetail {
  id: number;
  title: string;
  author: string;
  format: 'epub' | 'fb2';
  size: number;
  chapters: ChapterRef[];
  progress: ReadingProgress;
  createdAt: string;
  updatedAt: string;
}

/** Ответ `GET /api/books/:id/chapters/:index` — одна глава. */
export interface ChapterPayload {
  index: number;
  title: string;
  html: string;
  /** Длина текста в символах: база для процента и восстановления позиции. */
  length: number;
  /** Всего глав в книге. */
  total: number;
}

/** Подпись главы для оглавления и селекта: «12. Chapter name». */
export function chapterLabel(chapter: ChapterRef): string {
  const title = chapter.title?.trim();
  return title ? `${chapter.index + 1}. ${title}` : `Глава ${chapter.index + 1}`;
}
