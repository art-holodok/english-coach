/**
 * Режим повторения — в cookie, а не в localStorage.
 *
 * Причина та же, что у темы и настроек чтения (`DESIGN.md` §7): cookie видит и
 * сервер, и клиент, поэтому страница рендерится сразу в нужном режиме — без
 * «прыжка» после гидрации. Значение маленькое и не секретное.
 *
 * Режимов четыре (`self` | `choice` | `production` | `exercises`), и они
 * **взаимоисключающие**: это не набор независимых переключателей, а один выбор —
 * поэтому экран меняет их сегментом, а не свитчами (иначе два свитча могли бы
 * «включиться» вместе).
 *
 * Четвёртый режим — «Упражнения» (D32, шаг 10.1): дневной набор заданий на
 * примитивах `mask`/`choice`/`typing`/`order`. Раньше это был отдельный раздел
 * `/exercises`, но по сути это тот же способ повторения карточек, поэтому он
 * живёт сегментом рядом с остальными.
 */
export type CardsMode = 'self' | 'choice' | 'production' | 'exercises';

/**
 * Режимы для сегмента на `/cards` — подписи и иконки в одном месте.
 *
 * Витрина `/design` берёт их же, поэтому новый режим не появится на экране
 * без строки здесь (`DESIGN.md` §1).
 */
export const CARDS_MODE_OPTIONS: ReadonlyArray<{
  value: CardsMode;
  label: string;
  icon: string;
}> = [
  { value: 'self', label: 'Самооценка', icon: 'i-lucide-eye' },
  { value: 'choice', label: 'С выбором', icon: 'i-lucide-list-checks' },
  { value: 'production', label: 'Своими словами', icon: 'i-lucide-pen-line' },
  { value: 'exercises', label: 'Упражнения', icon: 'i-lucide-pen-line' },
];

const COOKIE_NAME = 'cards-mode';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Известные режимы: чужое/старое значение cookie читается как `self`. */
const MODES: readonly CardsMode[] = ['self', 'choice', 'production', 'exercises'];

export function useCardsMode() {
  const cookie = useCookie<CardsMode | null>(COOKIE_NAME, {
    default: () => null,
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  });

  /** Текущий режим: `self` (самооценка) по умолчанию. */
  const mode = computed<CardsMode>(() =>
    MODES.includes(cookie.value as CardsMode) ? (cookie.value as CardsMode) : 'self',
  );

  function setMode(next: CardsMode): void {
    cookie.value = next;
  }

  return { mode, setMode };
}
