/**
 * app.config.ts — смысловой слой дизайн-системы (второй слой после токенов).
 *
 * Здесь решается, какой токен играет какую роль: primary, neutral, success и т.д.,
 * плюс глобальные дефолты компонентов. Правка одного значения здесь меняет
 * вид всех экранов сразу — именно это избавляет от «точечных исправлений».
 */
export default defineAppConfig({
  ui: {
    colors: {
      primary: 'brand',
      neutral: 'slate',
    },
    // Базовые дефолты: одинаковые кнопки/поля везде, без локальных вариаций.
    button: {
      defaultVariants: {
        size: 'md',
      },
    },
    card: {
      slots: {
        root: 'rounded-2xl',
      },
    },
    // В Nuxt UI описание в UAlert идёт с opacity-90 — на мягких (soft) фонах
    // это уводит контраст ниже AA. Убираем прозрачность: цвет уже семантический.
    alert: {
      slots: {
        description: 'text-sm opacity-100',
      },
    },
    // Тап-таргет 36×36 (`DESIGN.md` §5) у свитча: дефолтная высота трека Nuxt UI —
    // 20px (вместе с границами 24), то есть ниже нормы. Поэтому размер `lg`
    // переопределён здесь один раз, а не `:ui`-оверрайдом на каждом экране
    // (`/cards`, `/reading`, `/design`). h-9 = 36, w-12 = 48, «бегунок» size-5;
    // шаг перевода внутрь трека: 48 - 4 (границы 2×2) - 20 = 24 = translate-x-6,
    // при нажатии бегунок растягивается до w-6 — шаг на 1 меньше (translate-x-5).
    switch: {
      variants: {
        size: {
          lg: {
            base: 'h-9 w-12',
            container: 'h-5',
            thumb:
              'size-5 group-active/switch:w-6 data-[state=checked]:translate-x-6 data-[state=checked]:group-active/switch:translate-x-5',
          },
        },
      },
    },
  },
});
