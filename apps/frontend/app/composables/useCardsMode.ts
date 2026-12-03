/**
 * Режим повторения — в cookie, а не в localStorage.
 *
 * Причина та же, что у темы и настроек чтения (`DESIGN.md` §7): cookie видит и
 * сервер, и клиент, поэтому страница рендерится сразу в нужном режиме — без
 * «прыжка» после гидрации. Значение маленькое и не секретное.
 */
export type CardsMode = 'self' | 'choice';

const COOKIE_NAME = 'cards-mode';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function useCardsMode() {
  const cookie = useCookie<CardsMode | null>(COOKIE_NAME, {
    default: () => null,
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  });

  /** Текущий режим: `self` (самооценка) по умолчанию. */
  const mode = computed<CardsMode>(() => (cookie.value === 'choice' ? 'choice' : 'self'));

  function setMode(next: CardsMode): void {
    cookie.value = next;
  }

  /** Чекбокс «С выбором ответа» (вкл/выкл). */
  const withChoice = computed({
    get: () => mode.value === 'choice',
    set: (value: boolean) => setMode(value ? 'choice' : 'self'),
  });

  return { mode, setMode, withChoice };
}
