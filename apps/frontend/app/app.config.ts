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
      // Кнопка — «таблетка»: полное скругление торцов (`DESIGN.md` §1/§4 —
      // кнопки скругляются целиком, панели/поля живут на своей шкале радиусов).
      // Правится здесь, а не на экранах: Nuxt UI кладёт в базовый слот `rounded-md`,
      // и без переопределения радиус разъезжается по 20+ местам (приветствие,
      // шапка, рейл, диалоги, панель темы, админка).
      // `rounded-full` перекрывает `rounded-md` через tailwind-merge — во всех
      // вариантах (`solid`/`outline`/`soft`/`subtle`/`ghost`/`link`), размерах
      // (`xs`…`xl`) и с `block`; иконочные кнопки (`square`, 36×36) становятся
      // круглыми, фокус-кольцо повторяет форму. `--ui-radius` не меняем: он
      // умножается для `rounded-lg/xl/2xl` и превратил бы в «таблетки» ещё и
      // поля, карточки и диалоги. Склейка `fieldGroup` (`rounded-e-none` и т.п.)
      // остаётся рабочей — префиксные классы не конфликтуют с базовым радиусом.
      slots: {
        base: 'rounded-full',
      },
      defaultVariants: {
        size: 'md',
      },
      // Залитая акцентная кнопка берёт `--accent-solid`, а не `--ui-primary`:
      // на 500-й ступени акцента белый текст `text-inverted` не дотягивает до AA
      // (бирюзовый 2.42:1, оранжевый 2.9:1), а `--accent-solid` для этого и
      // заведён (`main.css`, блок акцентов): светлая 5.47–8.47:1, тёмная
      // 5.98–9.59:1. Без акцента `--accent-solid` совпадает с `--ui-primary`
      // (brand-600/brand-400), поэтому дефолтный вид не меняется.
      // Правится здесь, а не на экранах: кнопок с `variant="solid"` в продукте
      // много, и ни одна не должна решать контраст сама.
      compoundVariants: [{ color: 'primary', variant: 'solid', class: 'accent-solid' }],
    },
    // Карточка — та же поверхность, что панель экрана (`DESIGN.md` §1): фон
    // `--surface-panel-bg`, граница 1px `--surface-panel-border`, радиус 28px
    // (`--radius-panel`), вместо внешнего ring/shadow-sm — внутренняя световая
    // грань `--surface-panel-ring`. Задаётся здесь, а не на 23 экранах: иначе
    // каждая карточка снова станет «серым островом» с радиусом 16px.
    // `ring-0` обязателен: Nuxt UI рисует границу через ring в варианте
    // `outline`, и без него внешнее кольцо остаётся поверх нашей границы.
    // `rounded-[var(--radius-panel)]` перекрывает базовый `rounded-lg` слота
    // (tailwind-merge снимает конфликт) — блок `--ui-radius` не меняется.
    card: {
      slots: {
        root: 'rounded-[var(--radius-panel)]',
      },
      variants: {
        variant: {
          outline: {
            root: 'bg-[var(--surface-panel-bg)] border border-[color:var(--surface-panel-border)] shadow-[var(--surface-panel-ring)] ring-0',
          },
          // Мягкая подложка сохраняется — меняется только рамка: та же граница и
          // грань, что у панели, вместо внешнего кольца. Заливка — плотный тон
          // `bg-elevated`, без alpha (`DESIGN.md` §2: полупрозрачных подложек нет).
          subtle: {
            root: 'bg-elevated border border-[color:var(--surface-panel-border)] shadow-[var(--surface-panel-ring)] ring-0',
          },
        },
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
