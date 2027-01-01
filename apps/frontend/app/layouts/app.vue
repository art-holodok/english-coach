<script setup lang="ts">
import { APP_SECTIONS, sectionPathMatches, type AppNavItem, type PaletteGroup } from '~/utils/app-nav';
import { useAuth } from '~/composables/useAuth';
import { useBranding } from '~/composables/useBranding';

/**
 * layouts/app.vue — оболочка приложения для авторизованного пользователя.
 *
 * Вид — по макету `/preview` (задача `mockup_shell_layout`): «остров» панелей на
 * холсте, рейл 240px слева и шапка-строка сверху, прокручивается только контент.
 *
 * Геометрия (числа — из макета):
 *   - корень занимает ровно видимую высоту окна (`h-[100svh]`) и не прокручивается;
 *   - контейнер `max-w-[104rem]` с отступом 14 / 16 / 20px и зазором 12 / 16px;
 *   - рейл — панель `surface-panel p-2.5`: 240px с подписями или 64px с иконками;
 *   - шапка — строка высотой по контенту, скролл живёт в `<main>`.
 *
 * Рейл на `lg+` живёт в двух состояниях (cookie `shell_rail`, SSR-safe):
 * `expanded` — 240px с подписями, `icons` — 64px, только значки (подписи
 * остаются в `sr-only` и в тултипах справа). Переключает шеврон вверху рейла
 * или `Cmd/Ctrl+B`. Третьего состояния — «спрятать совсем» — нет: макет его не
 * предусматривает, а скрытый рейл уносит навигацию из вида.
 * На `<lg` рейл — выезжающая колонка, всегда развёрнутая: открывается
 * «бургером» в шапке, закрывается оверлеем, `Escape` и сменой маршрута.
 *
 * В шапке слева — название текущего раздела (по маршруту, из `APP_SECTIONS` или
 * личных/сервисных ссылок) и дата дня, справа — вход в палитру команд, тема и
 * аватар. Название раздела здесь `<p>`, а не `h1`: единственный заголовок экрана
 * остаётся в контенте (задача `pages_single_title`).
 *
 * Внизу рейла — профиль: аватар 28px, имя и роль. Меню профиля (личные разделы,
 * витрина, админка, «Выйти») живёт на нём же — выход ровно в одном месте.
 *
 * Композиция собрана из компонентов Nuxt UI и семантических классов
 * (`surface-panel`, `surface-row`, `text-muted`): макетные классы `mock.css`
 * в продуктовые экраны не переносятся (`DESIGN.md` §1–2). Цвета меняются
 * в токенах, а не здесь.
 */
const route = useRoute();
const { user, isAdmin, logout } = useAuth();
const { title: brandTitle, subtitle: brandSubtitle } = useBranding();
const { isDark, toggle } = useThemeMode();

/** Рейл на телефоне — выезжающая колонка (`lg+` — постоянная, см. `railCollapsed`). */
const railOpen = ref(false);

/**
 * Свёрнутый рейл на `lg+`: 240px с подписями ↔ 64px с одними значками.
 *
 * Хранится в cookie, а не в localStorage: cookie видит и сервер, и клиент,
 * поэтому страница приходит уже в нужной ширине — без «прыжка» после гидрации
 * (`DESIGN.md` §7, как тема и настройки чтения). Значение чужое/старое (в
 * прежней версии оболочки было ещё состояние `hidden`) читается как
 * `expanded` — миграция не нужна.
 */
const RAIL_COOKIE = 'shell_rail';
const railCookie = useCookie<'expanded' | 'icons'>(RAIL_COOKIE, {
  default: () => 'expanded',
  sameSite: 'lax',
  path: '/',
  maxAge: 60 * 60 * 24 * 365,
});

const railCollapsed = computed<boolean>({
  get: () => railCookie.value === 'icons',
  set: (collapsed) => {
    railCookie.value = collapsed ? 'icons' : 'expanded';
  },
});

/** Шеврон вверху рейла и `Cmd/Ctrl+B`: свёрнутый ↔ развёрнутый. */
function toggleRail(): void {
  railCollapsed.value = !railCollapsed.value;
}

/** «Бургер» в шапке: после закрытия drawer фокус возвращается на него. */
const railButton = useTemplateRef<{ $el: HTMLElement }>('rail-button');
/** Палитра команд (Cmd+K / Ctrl+K). */
const paletteOpen = ref(false);
/** Состояние панели вида: её открывает и кнопка в шапке, и блок на `/settings`. */
const themePanelOpen = useState<boolean>('theme:panel-open', () => false);

/** Сервисные ссылки оболочки: витрина вида и админка (только администратору). */
const serviceLinks = computed<AppNavItem[]>(() => [
  { label: 'Витрина', icon: 'i-lucide-swatch-book', to: '/design' },
  ...(isAdmin.value ? [{ label: 'Админка', icon: 'i-lucide-layout-dashboard', to: '/admin' }] : []),
]);

/**
 * Личные разделы: «Прогресс» и «Настройки» живут в меню профиля, а не в рейле.
 *
 * Так решено в задаче `progress_and_error_drills`: прогресс смотрят по запросу
 * (D29: ничто не «кричит» о слабых местах само), поэтому вход — из меню профиля
 * и из виджета на «Дашборде», а не постоянным пунктом в списке разделов курса.
 * Настройки — того же рода: их открывают редко и по делу (задача
 * `settings_page_llm_model`), а не каждый заход в приложение.
 */
const accountLinks: AppNavItem[] = [
  {
    label: 'Прогресс',
    icon: 'i-lucide-line-chart',
    to: '/progress',
    description:
      'Что уже получается и что стоит подтянуть. Считается само по вашим занятиям, повторениям и сочинениям — отмечать ничего не нужно.',
  },
  {
    label: 'Настройки',
    icon: 'i-lucide-settings',
    to: '/settings',
    description:
      'Всё, что вы решаете сами: сколько новых карточек в день, режим занятий и модель для общения, модель для разбора ошибок, пароль и вид приложения.',
  },
];

const brandTagline = computed(() => brandSubtitle.value || 'Личный репетитор');
const userInitial = computed(() => (user.value?.login?.trim().charAt(0) || '?').toUpperCase());

/**
 * Подпись под именем в профиле — роль из `/api/auth/me`.
 *
 * Уровень (`B1 · Intermediate`, как в макете) бэкенд пока не отдаёт, поэтому
 * подпись честная: роль, а не выдуманная ступень. Когда появится уровень в
 * профиле ученика, подпись меняется здесь — больше нигде.
 */
const userRoleLabel = computed(() => (isAdmin.value ? 'Администратор' : 'Ученик'));

/**
 * Меню профиля: личные разделы (прогресс), сервисные ссылки и выход.
 *
 * Открывается с профиля внизу рейла. Ссылки ведут только туда, где что-то есть
 * (пункты «скоро» сюда не попадают).
 */
const accountMenu = computed(() => [
  [
    ...accountLinks.map((link) => ({ label: link.label, icon: link.icon, to: link.to })),
    { label: 'Витрина', icon: 'i-lucide-swatch-book', to: '/design' },
    ...(isAdmin.value
      ? [{ label: 'Админка', icon: 'i-lucide-layout-dashboard', to: '/admin' }]
      : []),
  ],
  [{ label: 'Выйти', icon: 'i-lucide-log-out', onSelect: () => logout() }],
]);

/** Активный пункт: `/reading` подсвечен и внутри читалки `/reading/12`. */
const isActive = (to?: string) => sectionPathMatches(to, route.path);

/**
 * Название раздела в шапке: пункт, которому принадлежит текущий путь.
 *
 * Смотрим и разделы курса, и личные/сервисные ссылки (`/progress`, `/design`):
 * иначе на этих экранах шапка оставалась бы с чужим названием. Для незнакомого
 * маршрута честнее показать имя приложения, чем раздел «по соседству».
 */
const currentSection = computed<AppNavItem | undefined>(() =>
  [...APP_SECTIONS, ...accountLinks, ...serviceLinks.value].find(
    (item) => item.to && sectionPathMatches(item.to, route.path),
  ),
);

const sectionLabel = computed(() => currentSection.value?.label ?? brandTitle.value);

/**
 * Описание текущего раздела для подсказки в шапке.
 *
 * Текст живёт в `APP_SECTIONS`/`accountLinks` (`app-nav.ts`), а не первым
 * абзацем страницы: один источник на рейл, палитру и шапку. У «Дашборда» и
 * сервисных страниц описания нет — тогда подсказки просто не рендерим.
 */
const sectionDescription = computed(() => currentSection.value?.description);

/**
 * Дата дня по-русски: «Среда, 3 декабря».
 *
 * Считается один раз на сервере и уходит в клиент через `useState` (payload SSR),
 * а не пересчитывается в браузере: так строка одинаковая на сервере и клиенте —
 * без рассинхрона гидрации (та же логика, что у темы в cookie, `DESIGN.md` §7).
 * Точку в конце `Intl` не ставит для полного месяца, но снимаем её на случай
 * смены локали — заголовок с точкой выглядит как обрыв фразы.
 */
const todayLabel = useState<string>('shell:today-label', () => {
  const formatted = new Intl.DateTimeFormat('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());
  const text = formatted.replace(/\.$/, '').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
});

/**
 * Палитра команд: переходы по существующим разделам и действия. Разделы «скоро»
 * сюда не попадают — команда не должна вести в пустоту. Порядок: сначала навигация,
 * затем действия.
 */
const paletteGroups = computed<PaletteGroup[]>(() => {
  const navigable = [...APP_SECTIONS, ...accountLinks, ...serviceLinks.value].filter(
    (item) => item.to,
  );

  return [
    {
      id: 'sections',
      label: 'Разделы',
      items: navigable.map((item) => ({
        label: item.label,
        icon: item.icon,
        to: item.to,
        // Закрываем палитру и когда маршрут не меняется (выбрали текущий раздел).
        onSelect: () => {
          paletteOpen.value = false;
        },
      })),
    },
    {
      id: 'actions',
      label: 'Действия',
      items: [
        {
          label: 'Сменить тему',
          icon: isDark.value ? 'i-lucide-sun' : 'i-lucide-moon',
          suffix: isDark.value ? 'тёмная' : 'светлая',
          onSelect: () => {
            paletteOpen.value = false;
            toggle();
          },
        },
        {
          label: 'Выйти',
          icon: 'i-lucide-log-out',
          onSelect: () => {
            paletteOpen.value = false;
            logout();
          },
        },
      ],
    },
  ];
});

/**
 * Шорткаты оболочки.
 *
 * `meta_k` в Nuxt UI сам превращается в Ctrl+K на не-Mac: своих слушателей
 * `keydown` не пишем. `usingInput: true` — чтобы сочетание срабатывало и из
 * поля ввода. `meta_b` (Cmd/Ctrl+B) сворачивает рейл до иконок и обратно —
 * то же, что шеврон вверху рейла; в полях ввода не перехватывается.
 *
 * `escape` объявлен **только пока открыт мобильный drawer**, и это не
 * оптимизация: Nuxt UI на каждом совпадении делает `preventDefault()`, а
 * reka-ui закрывает слой лишь при `!defaultPrevented`. Безусловный обработчик
 * съедал `Escape` у всех поповеров и диалогов оболочки: панель «Настройки вида»
 * (`ThemePanel`) не закрывалась с клавиатуры (критерий 13 задачи
 * `03_theme_profiles_server`), хотя это штатное поведение `UPopover`.
 * Пока закрывать нечего, `Escape` остаётся слоям reka-ui; когда drawer открыт,
 * поведение прежнее — закрыть его и вернуть фокус на «бургер».
 */
type LayoutShortcuts = Record<string, { handler: () => void; usingInput?: boolean }>;

const shortcuts = computed<LayoutShortcuts>(() => {
  const config: LayoutShortcuts = {
    meta_k: {
      handler: () => {
        paletteOpen.value = !paletteOpen.value;
      },
      usingInput: true,
    },
    meta_b: { handler: () => toggleRail() },
  };
  if (railOpen.value) config.escape = { handler: () => closeRail() };
  return config;
});

defineShortcuts(shortcuts);

/**
 * Закрытие мобильного drawer с возвратом фокуса на «бургер».
 *
 * Без переноса фокус остался бы в скрытой колонке (или в `<body>`): следующая
 * Tab начинала бы с начала страницы. Для смены маршрута возврат не нужен —
 * там фокус ставит сама навигация, поэтому маршрут закрывает drawer напрямую.
 */
function closeRail(): void {
  if (!railOpen.value) return;
  railOpen.value = false;
  nextTick(() => {
    railButton.value?.$el?.focus({ preventScroll: true });
  });
}

/* Пока открыт мобильный drawer, страница под ним не прокручивается.
   На `lg+` drawer не открывается — там рейл постоянный. */
let savedBodyOverflow = '';
watch(railOpen, (open) => {
  if (typeof document === 'undefined') return;
  if (open) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  } else {
    document.body.style.overflow = savedBodyOverflow;
  }
});

watch(() => route.path, () => {
  railOpen.value = false;
  paletteOpen.value = false;
  // Панель вида могла быть открыта кнопкой со страницы настроек — маршрут
  // сменился, и висеть над чужой страницей она не должна.
  themePanelOpen.value = false;
});

onUnmounted(() => {
  if (typeof document !== 'undefined') document.body.style.overflow = savedBodyOverflow;
});
</script>

<template>
  <div class="h-[100svh] overflow-hidden">
    <!-- Затемнение под мобильным рейлом: клик закрывает колонку -->
    <div
      v-if="railOpen"
      class="fixed inset-0 z-40 bg-inverted/20 backdrop-blur-sm lg:hidden"
      @click="closeRail"
    />

    <div class="mx-auto flex h-full w-full max-w-[104rem] gap-3 p-3.5 sm:p-4 lg:gap-4 lg:p-5">
      <!--
        Рейл: на `lg+` — постоянная колонка на всю высоту контейнера (240px
        с подписями или 64px с иконками, cookie `shell_rail`), ниже `lg` —
        выезжающая панель по кнопке в шапке. `visibility` (а не только сдвиг)
        нужна на телефоне: пункты закрытой колонки не должны ловить Tab; на
        `lg+` рейл виден всегда.
      -->
      <aside
        id="app-rail"
        class="surface-panel fixed inset-y-3.5 left-3.5 z-50 flex w-60 shrink-0 flex-col p-2.5 transition-[transform,width] duration-200 lg:visible lg:static lg:inset-auto lg:z-auto lg:h-full lg:translate-x-0"
        :class="[
          railOpen ? 'visible translate-x-0' : 'invisible -translate-x-[110%]',
          railCollapsed ? 'lg:w-16' : 'lg:w-60',
        ]"
      >
        <!--
          Верх рейла: бренд и шеврон сворачивания. Шеврон стоит на строке
          заголовка «Разделы» (а не рядом с брендом): в 240px бренду и без него
          тесно, и название не должно терять ширину из-за кнопки.
        -->
        <NuxtLink
          to="/"
          class="flex items-center gap-2.5 rounded-lg px-2 py-1.5 short:py-1"
          :class="railCollapsed ? 'lg:justify-center lg:px-0' : ''"
        >
          <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-inverted">
            <UIcon name="i-lucide-notebook-pen" class="size-4" aria-hidden="true" />
          </span>
          <!-- Подпись не удаляется из DOM: в свёрнутом виде она остаётся
               доступным именем ссылки (`sr-only`). -->
          <span class="min-w-0" :class="railCollapsed ? 'lg:sr-only' : ''">
            <span class="block truncate text-sm font-semibold text-highlighted">{{ brandTitle }}</span>
            <span class="block truncate text-xs text-muted">{{ brandTagline }}</span>
          </span>
        </NuxtLink>

        <div
          class="mt-4 flex items-center justify-between gap-1 pl-2.5 pr-1 short:mt-3"
          :class="railCollapsed ? 'lg:justify-center lg:px-0' : ''"
        >
          <p
            class="text-xs font-medium uppercase tracking-wider text-muted"
            :class="railCollapsed ? 'lg:sr-only' : ''"
          >
            Разделы
          </p>

          <!-- Шеврон есть только на `lg+`: на телефоне рейл — drawer, и он всегда
               развёрнут (сворачивать нечего). 36×36 — порог тап-таргета
               `DESIGN.md` §5. -->
          <UButton
            :icon="railCollapsed ? 'i-lucide-chevron-right' : 'i-lucide-chevron-left'"
            class="hidden shrink-0 lg:inline-flex"
            color="neutral"
            variant="ghost"
            size="lg"
            :aria-label="railCollapsed ? 'Развернуть меню' : 'Свернуть меню до иконок'"
            :aria-expanded="!railCollapsed"
            @click="toggleRail"
          />
        </div>

        <nav class="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto" aria-label="Разделы приложения">
          <!--
            Пункт раздела — ссылка (не кнопка): раздел — это место в приложении,
            и открываться он должен в новой вкладке по Ctrl+клику. Разделы
            «скоро» остаются текстом с бейджем — они никуда не ведут и не ловят
            Tab. Активный пункт помечен и цветом, и `aria-current`.
          -->
          <template v-for="section in APP_SECTIONS" :key="section.label">
            <UTooltip
              v-if="section.to"
              :text="section.label"
              :content="{ side: 'right' }"
              :disabled="!railCollapsed"
            >
              <NuxtLink
                :to="section.to"
                :aria-current="isActive(section.to) ? 'page' : undefined"
                class="surface-hover flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none short:py-1.5"
                :class="[
                  isActive(section.to) ? 'bg-primary-soft font-medium accent-on-soft' : 'text-muted hover:text-highlighted',
                  railCollapsed ? 'lg:h-9 lg:justify-center lg:px-0' : '',
                ]"
              >
                <UIcon :name="section.icon" class="size-4 shrink-0" aria-hidden="true" />
                <span class="truncate" :class="railCollapsed ? 'lg:sr-only' : ''">{{ section.label }}</span>
              </NuxtLink>
            </UTooltip>

            <UTooltip
              v-else
              :text="`${section.label} — скоро`"
              :content="{ side: 'right' }"
              :disabled="!railCollapsed"
            >
              <span
                class="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm text-muted short:py-1.5"
                :class="railCollapsed ? 'lg:h-9 lg:justify-center lg:px-0' : ''"
              >
                <UIcon :name="section.icon" class="size-4 shrink-0" aria-hidden="true" />
                <span class="truncate" :class="railCollapsed ? 'lg:sr-only' : ''">{{ section.label }}</span>
                <!-- Бейдж «скоро» в 44px полезной ширины нечитаем: в свёрнутом
                     виде остаётся только значок, а «скоро» приходит в тултипе. -->
                <UBadge
                  class="ml-auto"
                  :class="railCollapsed ? 'lg:hidden' : ''"
                  color="neutral"
                  variant="subtle"
                >
                  скоро
                </UBadge>
              </span>
            </UTooltip>
          </template>

          <!-- Сервисные ссылки: витрина вида и админка -->
          <div class="my-2 h-px bg-border" />

          <UTooltip
            v-for="link in serviceLinks"
            :key="link.to"
            :text="link.label"
            :content="{ side: 'right' }"
            :disabled="!railCollapsed"
          >
            <NuxtLink
              :to="link.to"
              :aria-current="isActive(link.to) ? 'page' : undefined"
              class="surface-hover flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none short:py-1.5"
              :class="[
                isActive(link.to) ? 'bg-primary-soft font-medium accent-on-soft' : 'text-muted hover:text-highlighted',
                railCollapsed ? 'lg:h-9 lg:justify-center lg:px-0' : '',
              ]"
            >
              <UIcon :name="link.icon" class="size-4 shrink-0" aria-hidden="true" />
              <span class="truncate" :class="railCollapsed ? 'lg:sr-only' : ''">{{ link.label }}</span>
            </NuxtLink>
          </UTooltip>
        </nav>

        <!--
          Низ рейла — профиль. Меню на нём же (прогресс, витрина, админка,
          «Выйти»): выход ровно в одном месте, в шапке его нет. Доступное имя
          собирается из содержимого, без `aria-label`: при `aria-label` имя не
          совпадало с видимым текстом — axe `label-content-name-mismatch`.
        -->
        <div class="shrink-0 border-t border-default pt-1">
          <UDropdownMenu
            :items="accountMenu"
            :content="{ align: 'start', side: 'top' }"
            :ui="{ item: 'min-h-9' }"
          >
            <UButton
              color="neutral"
              variant="ghost"
              size="lg"
              block
              class="justify-start"
              :class="railCollapsed ? 'lg:justify-center lg:px-0' : ''"
            >
              <span class="sr-only">Меню профиля:</span>
              <span
                class="flex size-7 shrink-0 items-center justify-center rounded-full bg-elevated text-xs font-medium text-highlighted"
                aria-hidden="true"
              >
                {{ userInitial }}
              </span>
              <span class="min-w-0 text-left" :class="railCollapsed ? 'lg:sr-only' : ''">
                <span class="block truncate text-sm text-highlighted">{{ user?.login ?? 'Вы вошли' }}</span>
                <span class="block truncate text-xs text-muted">{{ userRoleLabel }}</span>
              </span>
            </UButton>
          </UDropdownMenu>
        </div>
      </aside>

      <div class="flex h-full min-w-0 flex-1 flex-col gap-3 lg:gap-4">
        <!--
          Шапка — панель (`surface-panel`, как рейл и карточки: радиус 28px,
          та же плотность и стекло): слева раздел и дата, справа поиск, вид,
          тема и аватар. Название — `p`: `h1` остаётся в контенте страницы.
        -->
        <header class="surface-panel flex shrink-0 items-center gap-2 px-4 py-2">
          <UButton
            ref="rail-button"
            class="lg:hidden"
            icon="i-lucide-menu"
            color="neutral"
            variant="ghost"
            size="lg"
            aria-label="Открыть меню"
            :aria-expanded="railOpen"
            aria-controls="app-rail"
            @click="railOpen = true"
          />

          <div class="min-w-0">
            <!--
              Название раздела — и есть триггер подсказки: наведение (и фокус с
              клавиатуры) показывает, что это за экран. Текст — `description` из
              `app-nav.ts`, тот же, что раньше был первым абзацем страницы.
              Отдельной кнопки-«ⓘ» нет: она делала строку на 16px выше и
              разъезжались высоты шапки между разделами.

              Размер — `text-base`/`leading-5` (16px при строке 20px), а не
              `text-sm` (14px): шапка читается как заголовок текущего экрана, а
              не как служебная строка. Межстрочный интервал задан явно: у
              `text-base` по умолчанию `leading-6` (24px), и высота шапки
              выросла бы до 58px — инвариант 54px держится строкой 20px
              (+ дата `text-xs` 16px = 36px контента, `e2e/tests/shell-rail.spec.ts`).
            -->
            <UTooltip
              v-if="sectionDescription"
              :text="sectionDescription"
              :content="{ side: 'bottom', align: 'start' }"
              :ui="{ content: 'max-w-xs h-auto items-start', text: 'whitespace-normal' }"
              :delay-duration="200"
            >
              <p
                tabindex="0"
                class="truncate rounded text-base font-medium leading-5 text-highlighted focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
              >
                {{ sectionLabel }}
              </p>
            </UTooltip>
            <p v-else class="truncate text-base font-medium leading-5 text-highlighted">{{ sectionLabel }}</p>
            <p class="hidden truncate text-xs text-muted sm:block">{{ todayLabel }}</p>
          </div>

          <div class="ml-auto flex shrink-0 items-center gap-2">
            <!--
              Поле поиска — вход в палитру команд: тот же, что Cmd+K. На телефоне
              вместо поля иконка (поле шириной 208px не помещается в строку).
              Кнопка, а не `UInput`: это не ввод, а открытие окна — поле
              оставалось бы с «пустым» значением и лишним Tab.

              Высота: 32px на десктопе (как в макете), 36px до `lg` — порог
              тап-таргета `DESIGN.md` §5 на планшете и телефоне.
            -->
            <button
              type="button"
              class="surface-row surface-hover hidden h-9 w-52 items-center gap-2 px-2.5 text-sm text-muted transition-colors hover:text-highlighted focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none md:flex lg:h-8"
              aria-keyshortcuts="Meta+K"
              @click="paletteOpen = true"
            >
              <UIcon name="i-lucide-search" class="size-4 shrink-0" aria-hidden="true" />
              <span class="truncate">Найти</span>
              <!-- Ярлык клавиши — украшение: в доступное имя он не входит,
                   клавиша отдана `aria-keyshortcuts`. Символ платформенный:
                   `⌘` на macOS (класс `ui-macos` ставит `useKbd`), `Ctrl` — на
                   остальных, как и у самих горячих клавиш (`defineShortcuts`). -->
              <UKbd class="ml-auto" size="sm" aria-hidden="true">
                <span class="hidden in-[.ui-macos]:inline">⌘</span><span class="in-[.ui-macos]:hidden pr-0.5">Ctrl</span>K
              </UKbd>
            </button>

            <UButton
              class="md:hidden"
              icon="i-lucide-search"
              color="neutral"
              variant="ghost"
              size="lg"
              aria-label="Найти"
              aria-keyshortcuts="Meta+K"
              @click="paletteOpen = true"
            />

            <!-- Настройки вида (профили, акцент, заливка, фон, шрифт): кнопка
                 справа от поиска, слева от темы. Панель живёт в поповере и
                 правит `<html>`, поэтому её место — оболочка, а не экран. -->
            <ThemePanel />

            <!-- Один компонент темы на всё приложение (русская подпись, 36×36). -->
            <ThemeToggle />

            <!-- Аватар в шапке — как в макете: тот же круг, что в профиле рейла.
                 Действий у него нет (меню профиля — в рейле), поэтому он
                 декоративный и не обещает клика. -->
            <span
              class="flex size-8 shrink-0 items-center justify-center rounded-full bg-elevated text-xs font-medium text-highlighted"
              aria-hidden="true"
            >
              {{ userInitial }}
            </span>
          </div>
        </header>

        <!-- Прокручивается только контент: шапка и рейл неподвижны. Колонок у
             оболочки нет — раскладку раздела задаёт страница. -->
        <main class="min-h-0 flex-1 overflow-y-auto">
          <slot />
        </main>
      </div>
    </div>

    <AppCommandPalette v-model:open="paletteOpen" :groups="paletteGroups" />
  </div>
</template>
