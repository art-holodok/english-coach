/**
 * Навигация оболочки приложения — один список для рейла и палитры команд.
 *
 * Активны «Сегодня», «Чтение», «Занятия», «Карточки» и «Словарь»; остальные разделы
 * появятся на следующих этапах (`docs/tutor/40-scope.md`). Они уже видны в рейле, но
 * выключены и помечены «скоро» — структура понятна сразу, а ссылка не ведёт в
 * пустоту. Когда раздел появится, у пункта просто снимается `soon` и появляется `to`.
 *
 * Порядок повторяет путь владельца: прочитал → повторил → посмотрел и поправил
 * свой словарь. Поэтому «Словарь» стоит сразу после «Карточки», до «Упражнений»:
 * словарь — вход в повторение, а не отчёт после него.
 *
 * Иконки — статичные строки `i-lucide-*`: их находит сборка значков (динамически
 * собранное имя может в бандл не попасть и кнопка останется пустой).
 */
export interface AppNavItem {
  /** Подпись пункта. */
  label: string;
  /** Иконка Lucide. */
  icon: string;
  /** Маршрут раздела. У разделов «скоро» его нет. */
  to?: string;
  /** Раздел ещё не реализован: пункт неактивен, в палитре его нет. */
  soon?: boolean;
}

/** Разделы приложения по порядку (как в макете `/preview`). */
export const APP_SECTIONS: AppNavItem[] = [
  { label: 'Сегодня', icon: 'i-lucide-sparkles', to: '/' },
  { label: 'Чтение', icon: 'i-lucide-book-open', to: '/reading' },
  { label: 'Занятия', icon: 'i-lucide-message-circle', to: '/chat' },
  { label: 'Карточки', icon: 'i-lucide-layers', to: '/cards' },
  { label: 'Словарь', icon: 'i-lucide-library-big', to: '/dictionary' },
  { label: 'Упражнения', icon: 'i-lucide-pen-line', soon: true },
  { label: 'Сочинения', icon: 'i-lucide-feather', soon: true },
  { label: 'План', icon: 'i-lucide-calendar-check', soon: true },
];

/**
 * Раздел, которому принадлежит путь: `/reading` и `/reading/12` — один пункт.
 * Иначе внутри читалки рейл не подсвечивал бы ничего, а шапка показывала
 * «Сегодня» посреди книги.
 */
export function sectionPathMatches(to: string | undefined, path: string): boolean {
  if (!to) return false;
  if (to === '/') return path === '/';
  return path === to || path.startsWith(`${to}/`);
}

/** Пункт палитры команд: переход (`to`) или действие (`onSelect`). */
export interface PaletteItem {
  label: string;
  icon?: string;
  /** Пояснение справа от подписи (например, текущая тема). */
  suffix?: string;
  to?: string;
  onSelect?: () => void;
}

/** Группа палитры команд. */
export interface PaletteGroup {
  id: string;
  label: string;
  items: PaletteItem[];
}
