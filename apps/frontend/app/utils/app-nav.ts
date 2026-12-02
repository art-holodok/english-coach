/**
 * Навигация оболочки приложения — один список для рейла и палитры команд.
 *
 * Пока у продукта есть только «Сегодня»: остальные разделы появятся на этапах 2+
 * (`docs/tutor/40-scope.md`). Они уже видны в рейле, но выключены и помечены
 * «скоро» — структура понятна сразу, а ссылка не ведёт в пустоту. Когда раздел
 * появится, у пункта просто снимается `soon` и появляется `to`.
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
  { label: 'Занятия', icon: 'i-lucide-message-circle', soon: true },
  { label: 'Карточки', icon: 'i-lucide-layers', soon: true },
  { label: 'Упражнения', icon: 'i-lucide-pen-line', soon: true },
  { label: 'Сочинения', icon: 'i-lucide-feather', soon: true },
  { label: 'План', icon: 'i-lucide-calendar-check', soon: true },
];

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
