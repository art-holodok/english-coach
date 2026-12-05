<script setup lang="ts">
import { APP_SECTIONS, sectionPathMatches, type AppNavItem, type PaletteGroup } from '~/utils/app-nav';
import { useAuth } from '~/composables/useAuth';
import { useBranding } from '~/composables/useBranding';

/**
 * layouts/app.vue — оболочка приложения для авторизованного пользователя.
 *
 * Что даёт: слева рейл с разделами курса (сразу видно, из чего состоит
 * приложение). Любой раздел и действие доступны одной командой
 * (Cmd+K / Ctrl+K), поэтому до нужного места не нужно искать ссылку по экрану.
 *
 * Правой колонки в оболочке нет: виджет «Активность за неделю» живёт только на
 * главной (`pages/index.vue`, задача `week_activity_home_only`) — в рабочих
 * разделах он занимал вертикаль и мешал ленте занятия.
 *
 * Верхней шапки на десктопе нет: название раздела показывается один раз — в
 * контенте (`h1` страницы, задача `pages_single_title`). Поиск, тема и профиль
 * переехали в рейл: они нужны редко и не должны занимать вертикаль у всех
 * экранов. На телефоне остаётся узкая полоса (44px) с меню, поиском и профилем.
 *
 * Рейл на `lg+` живёт в трёх состояниях (cookie `shell_rail`, SSR-safe):
 * `expanded` — 256px с подписями, `icons` — 64px, только значки (подписи
 * остаются в `sr-only` и в тултипах), `hidden` — 0px, у левого края остаётся
 * 12px зона: наведение показывает кнопку раскрытия, и она же достижима с
 * клавиатуры (Tab → focus-visible). На `<lg` рейл — выезжающая колонка, всегда
 * развёрнутая: состояние рейла на телефон не влияет.
 *
 * Композиция взята из макета `/preview`, но собрана только из компонентов
 * Nuxt UI и семантических классов (`bg-default`, `bg-elevated`, `border-default`,
 * `text-muted`): макетные классы `mock.css` в продуктовые экраны не переносятся
 * (`DESIGN.md` §1–2). Цвета меняются в токенах, а не здесь.
 */
const route = useRoute();
const { user, isAdmin, logout } = useAuth();
const { title: brandTitle, subtitle: brandSubtitle } = useBranding();
const { isDark, toggle } = useThemeMode();

/** Рейл на телефоне — выезжающая колонка, на `lg+` — закреплённая. */
const railOpen = ref(false);
/** Палитра команд (Cmd+K / Ctrl+K). */
const paletteOpen = ref(false);

/**
 * Три состояния рейла на `lg+`. Хранятся в cookie, а не в localStorage:
 * cookie видит и сервер, и клиент, поэтому страница приходит уже в нужном
 * состоянии — без «прыжка» после гидрации (`DESIGN.md` §7, как тема и
 * настройки чтения). По умолчанию рейл развёрнут.
 */
type RailState = 'expanded' | 'icons' | 'hidden';

const RAIL_COOKIE = 'shell_rail';
const RAIL_STATES: readonly RailState[] = ['expanded', 'icons', 'hidden'];

const railCookie = useCookie<RailState>(RAIL_COOKIE, {
  default: () => 'expanded',
  sameSite: 'lax',
  path: '/',
  maxAge: 60 * 60 * 24 * 365,
});

/** Текущее состояние: значение cookie, приведённое к известному (чужое — дефолт). */
const railState = computed<RailState>({
  get: () => (RAIL_STATES.includes(railCookie.value) ? railCookie.value : 'expanded'),
  set: (next) => {
    railCookie.value = next;
  },
});

const railExpanded = computed(() => railState.value === 'expanded');
const railIcons = computed(() => railState.value === 'icons');
const railHidden = computed(() => railState.value === 'hidden');

/** Шеврон вверху рейла: развёрнут ↔ иконки. */
function toggleRail(): void {
  railState.value = railExpanded.value ? 'icons' : 'expanded';
}

/**
 * Скрыть рейл. Мобильный drawer закрываем вместе с состоянием: на `<lg` рейл
 * всегда развёрнут, и оставлять открытую колонку без видимого рейла нельзя.
 */
function hideRail(): void {
  railState.value = 'hidden';
  railOpen.value = false;
}

/**
 * Раскрыть рейл из скрытого состояния.
 *
 * Фокус переносим на шеврон рейла: кнопка раскрытия исчезает вместе с зоной
 * (событие пришло из неё), и без переноса фокус упал бы в `<body>` — следующая
 * Tab начинала бы с начала страницы.
 */
async function showRail(): Promise<void> {
  railState.value = 'expanded';
  await nextTick();
  focusRailToggle();
}

/**
 * Ставит фокус на шеврон рейла — устойчиво, а не «одним вызовом».
 *
 * К моменту вызова зона раскрытия уже размонтирована (состояние `hidden`
 * исчезло), а браузер фокус из удалённого узла возвращает в `<body>` — и
 * делает это не обязательно до нашего `focus()`: сброс может прийти уже после
 * микротаска (и после `nextTick`). Поэтому: пробуем сразу, а затем на
 * ближайших кадрах проверяем результат (там же Vue дописывает классы видимости
 * рейла, без которых `focus()` молча ничего не делает) и при потере ставим
 * фокус снова. Пара кадров — за это время состояние стабилизируется; после
 * третьей попытки цепочка обрывается.
 */
function focusRailToggle(attempt = 0): void {
  if (typeof document === 'undefined') return;

  const findToggle = () => document.querySelector<HTMLElement>('[data-rail-toggle]');
  findToggle()?.focus({ preventScroll: true });

  if (attempt >= 2) return;

  // Проверяем результат в следующей задаче (браузер «починяет» фокус уже после
  // текущей) и на следующем кадре (к этому моменту Vue дописал классы
  // видимости). Обе проверки смотрят на `activeElement`, поэтому лишнего
  // фокуса не получается: кто первый успел — тот и остановил цепочку.
  const retry = () => {
    const toggle = findToggle();
    if (toggle && document.activeElement !== toggle) focusRailToggle(attempt + 1);
  };

  setTimeout(retry, 0);
  requestAnimationFrame(retry);
}

/**
 * Ширина рейла на `lg+`. Скрытие — именно через ширину, а не только
 * `translate`: иначе на месте рейла остаётся мёртвая полоса, по которой нельзя
 * кликнуть, и контент не добирает место. На `<lg` ширина всегда `w-64`
 * (мобильный лейаут базовый, состояния рейла его не касаются).
 */
const railWidthClass = computed(() => {
  if (railIcons.value) return 'lg:w-16';
  if (railHidden.value) return 'lg:w-0 lg:ml-0 lg:border-0 lg:p-0 lg:bg-transparent lg:shadow-none';
  return 'lg:w-60';
});

/**
 * Видимость рейла. `visibility` (а не только сдвиг) — затем, чтобы пункты
 * закрытого мобильного drawer и скрытого рейла не ловили Tab: у невидимого
 * элемента нет фокуса и его нет в дереве доступности.
 */
const railVisibilityClass = computed(() => [
  railOpen.value ? 'visible' : 'invisible',
  railHidden.value ? 'lg:invisible' : 'lg:visible',
]);

/** Сервисные ссылки оболочки: витрина вида и админка (только администратору). */
const serviceLinks = computed<AppNavItem[]>(() => [
  { label: 'Витрина', icon: 'i-lucide-swatch-book', to: '/design' },
  ...(isAdmin.value ? [{ label: 'Админка', icon: 'i-lucide-layout-dashboard', to: '/admin' }] : []),
]);

/**
 * Личные разделы: «Прогресс» живёт в меню профиля, а не в рейле.
 *
 * Так решено в задаче `progress_and_error_drills`: прогресс смотрят по запросу
 * (D29: ничто не «кричит» о слабых местах само), поэтому вход — из меню профиля
 * и из виджета на «Сегодня», а не постоянным пунктом в списке разделов курса.
 */
const accountLinks: AppNavItem[] = [
  { label: 'Прогресс', icon: 'i-lucide-line-chart', to: '/progress' },
];

const brandTagline = computed(() => brandSubtitle.value || 'Личный репетитор');
const userInitial = computed(() => (user.value?.login?.trim().charAt(0) || '?').toUpperCase());

/**
 * Меню профиля: личные разделы (прогресс), сервисные ссылки и выход.
 *
 * Живёт внизу рейла рядом с логином — и в мобильной полосе на аватаре.
 * Ссылки ведут только туда, где что-то есть (пункты «скоро» сюда не попадают).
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
 * Выравнивание пункта рейла: в развёрнутом виде — по левому краю (значок +
 * подпись), в «иконках» — по центру. Состояние применяется только с `lg`,
 * поэтому мобильный drawer всегда выглядит развёрнутым.
 *
 * Все пункты рейла — `size="lg"`: у иконочного/однострочного пункта это ровно
 * 36px по высоте (`py-2` + значок 20px), тап-таргет `DESIGN.md` §5. Дефолтный
 * `md` давал 32px — ниже порога и в мобильном drawer, и на планшете.
 */
const railItemClass = computed(() =>
  railIcons.value ? 'justify-start rounded-xl lg:justify-center' : 'justify-start rounded-xl',
);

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
 * Горячая клавиша палитры. `meta_k` в Nuxt UI сам превращается в Ctrl+K на
 * не-Mac: своих слушателей `keydown` не пишем. `usingInput: true` — чтобы
 * сочетание срабатывало и из поля ввода.
 */
defineShortcuts({
  meta_k: {
    handler: () => {
      paletteOpen.value = !paletteOpen.value;
    },
    usingInput: true,
  },
  escape: () => {
    if (railOpen.value) railOpen.value = false;
  },
});

/* Мобильный рейл: закрывается по Esc, клику по фону и смене маршрута.
   Пока рейл открыт, страница под ним не прокручивается. */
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
});

onUnmounted(() => {
  if (typeof document !== 'undefined') document.body.style.overflow = savedBodyOverflow;
});
</script>

<template>
  <div class="flex min-h-dvh">
    <!-- Затемнение под мобильным рейлом -->
    <div
      v-if="railOpen"
      class="fixed inset-0 z-40 bg-inverted/20 backdrop-blur-sm lg:hidden"
      @click="railOpen = false"
    />

    <!--
      Скрытый рейл (`lg+`): полоса 12px у левого края. Наведение показывает
      кнопку раскрытия, мышь ушла — кнопка исчезает. Кнопка остаётся в дереве и
      в порядке табуляции (opacity, а не display), поэтому Tab доводит до неё и
      `focus-visible` её проявляет: скрытый рейл открывается без мыши.
      `pointer-events` включается только когда кнопка видна — иначе невидимая
      кнопка перехватывала бы клики по контенту справа от полосы.
    -->
    <div v-if="railHidden" class="group fixed inset-y-0 left-0 z-20 hidden w-3 lg:block">
      <UButton
        icon="i-lucide-chevron-right"
        color="neutral"
        variant="outline"
        size="lg"
        class="pointer-events-none absolute top-1/2 left-0 -translate-y-1/2 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
        aria-label="Показать меню"
        aria-expanded="false"
        aria-controls="app-rail"
        @click="showRail"
      />
    </div>

    <!--
      Рейл: на `lg+` закреплён и живёт в трёх состояниях, ниже `lg` — выезжает
      по кнопке в мобильной полосе и всегда развёрнут. Вид — панель-«остров» из
      макета `/preview`: отступ от краёв 14px, ширина 240px, радиус 28px.
    -->
    <aside
      id="app-rail"
      class="surface-panel fixed inset-y-3.5 left-3.5 z-50 flex w-60 shrink-0 flex-col p-2.5 transition-[transform,width,visibility] duration-200 lg:sticky lg:top-5 lg:inset-auto lg:my-5 lg:ml-5 lg:h-[calc(100dvh-2.5rem)] lg:translate-x-0 lg:overflow-hidden"
      :class="[
        railOpen ? 'translate-x-0' : '-translate-x-[110%]',
        railWidthClass,
        railVisibilityClass,
      ]"
    >
      <div class="flex min-h-0 flex-1 flex-col transition-opacity duration-200" :class="railHidden ? 'lg:opacity-0' : ''">
        <!-- Верх рейла: бренд и кнопка сворачивания (развёрнут ↔ иконки) -->
        <div class="flex shrink-0 items-center gap-1 px-2 pt-2" :class="railIcons ? 'lg:flex-col' : ''">
          <NuxtLink
            to="/"
            class="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
            :class="railIcons ? 'lg:flex-none lg:justify-center lg:p-0' : ''"
          >
            <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-inverted">
              <UIcon name="i-lucide-notebook-pen" class="size-4" />
            </span>
            <span class="min-w-0" :class="railIcons ? 'lg:sr-only' : ''">
              <span class="block truncate text-sm font-semibold text-highlighted">{{ brandTitle }}</span>
              <span class="block truncate text-xs text-muted">{{ brandTagline }}</span>
            </span>
          </NuxtLink>

          <UButton
            :icon="railExpanded ? 'i-lucide-chevron-left' : 'i-lucide-chevron-right'"
            data-rail-toggle
            color="neutral"
            variant="ghost"
            size="lg"
            :class="railIcons ? 'lg:mx-auto' : ''"
            :aria-label="railExpanded ? 'Свернуть меню до иконок' : 'Развернуть меню'"
            :aria-expanded="railExpanded"
            aria-controls="app-rail"
            @click="toggleRail"
          />
        </div>

        <!-- Поиск: тот же вход в палитру, что и ⌘K, — в развёрнутом виде с
             подписью и ярлыком клавиши, в «иконках» — значок с тултипом. -->
        <div class="shrink-0 px-2 pt-2">
          <UTooltip text="Найти" :disabled="!railIcons">
            <UButton
              icon="i-lucide-search"
              color="neutral"
              variant="outline"
              size="lg"
              block
              :class="railItemClass"
              aria-keyshortcuts="Meta+K"
              @click="paletteOpen = true"
            >
              <span :class="railIcons ? 'lg:sr-only' : ''">Найти</span>

              <!-- Ярлык клавиши — украшение: в доступное имя он не входит
                   (`aria-hidden`), клавиша отдана `aria-keyshortcuts`. -->
              <template #trailing>
                <span
                  class="ml-auto flex items-center gap-1"
                  :class="railIcons ? 'lg:hidden' : ''"
                  aria-hidden="true"
                >
                  <UKbd size="sm" value="meta" />
                  <span class="text-xs text-muted">K</span>
                </span>
              </template>
            </UButton>
          </UTooltip>
        </div>

        <nav class="min-h-0 flex-1 overflow-y-auto px-2 py-2" aria-label="Разделы приложения">
          <p class="px-2.5 pb-1 text-xs font-medium uppercase tracking-wider text-muted" :class="railIcons ? 'lg:sr-only' : ''">
            Разделы
          </p>

          <UTooltip
            v-for="section in APP_SECTIONS"
            :key="section.label"
            :text="section.soon ? `${section.label} — скоро` : section.label"
            :disabled="!railIcons"
          >
            <UButton
              :to="section.to"
              :icon="section.icon"
              :disabled="section.soon"
              :title="section.soon ? 'Раздел появится на следующих этапах' : undefined"
              color="neutral"
              size="lg"
              variant="ghost"
              :class="[
                railItemClass,
                isActive(section.to) ? 'bg-primary-soft font-medium text-primary' : '',
              ]"
              block
            >
              <!-- Подпись не удаляется из DOM: в «иконках» она остаётся
                   доступным именем (`sr-only`), иначе пункт теряет название
                   (axe `label-content-name-mismatch`, e2e ищет по имени). -->
              <span :class="railIcons ? 'lg:sr-only' : ''">{{ section.label }}</span>

              <template v-if="section.soon" #trailing>
                <UBadge class="ml-auto" :class="railIcons ? 'lg:hidden' : ''" color="neutral" variant="subtle" size="sm">
                  скоро
                </UBadge>
              </template>
            </UButton>
          </UTooltip>

          <div class="my-2 h-px bg-border" />
          <p class="px-2.5 pb-1 text-xs font-medium uppercase tracking-wider text-muted" :class="railIcons ? 'lg:sr-only' : ''">
            Сервис
          </p>

          <UTooltip
            v-for="link in serviceLinks"
            :key="link.to"
            :text="link.label"
            :disabled="!railIcons"
          >
            <UButton
              :to="link.to"
              :icon="link.icon"
              color="neutral"
              size="lg"
              variant="ghost"
              :class="[
                railItemClass,
                isActive(link.to) ? 'bg-primary-soft font-medium text-primary' : '',
              ]"
              block
            >
              <span :class="railIcons ? 'lg:sr-only' : ''">{{ link.label }}</span>
            </UButton>
          </UTooltip>
        </nav>

        <!-- Низ рейла: профиль, тема, выход и скрытие рейла -->
        <div class="shrink-0 border-t border-default p-2">
          <UDropdownMenu
            :items="accountMenu"
            :content="{ align: 'start', side: 'top' }"
            :ui="{ item: 'min-h-9' }"
          >
            <!-- Доступное имя собирается из содержимого, без `aria-label`: при
                 `aria-label` имя не совпадало с видимым текстом («admin
                 Администратор») — axe `label-content-name-mismatch` (serious).
                 Инициал остаётся декоративным, логин и роль дают имя. -->
            <UButton color="neutral" variant="ghost" size="lg" block :class="railItemClass">
              <span class="sr-only">Меню профиля:</span>
              <span
                class="flex size-8 shrink-0 items-center justify-center rounded-full bg-elevated text-xs font-medium text-highlighted"
                aria-hidden="true"
              >
                {{ userInitial }}
              </span>
              <span class="min-w-0 text-left" :class="railIcons ? 'lg:sr-only' : ''">
                <span class="block truncate text-sm text-highlighted">{{ user?.login ?? 'Вы вошли' }}</span>
                <span class="block truncate text-xs text-muted">{{ isAdmin ? 'Администратор' : 'Ученик' }}</span>
              </span>
            </UButton>
          </UDropdownMenu>

          <div class="mt-1 flex items-center gap-1" :class="railIcons ? 'lg:flex-col' : ''">
            <!-- Один компонент темы на всё приложение (русская подпись, 36×36). -->
            <ThemeToggle />

            <UButton
              icon="i-lucide-log-out"
              color="neutral"
              variant="ghost"
              size="lg"
              :block="railIcons"
              :class="railIcons ? railItemClass : 'flex-1 justify-start'"
              @click="logout"
            >
              <span :class="railIcons ? 'lg:sr-only' : ''">Выйти</span>
            </UButton>
          </div>

          <!-- Скрытие рейла — только на `lg+`: на `<lg` рейл это выезжающий
               drawer, он всегда развёрнут, и состояния рейла его не касаются
               (`max-lg:hidden` вместо удаления из DOM — на `lg+` тот же пункт). -->
          <UButton
            icon="i-lucide-panel-left-close"
            color="neutral"
            variant="ghost"
            size="lg"
            block
            :class="['max-lg:hidden', railItemClass]"
            aria-controls="app-rail"
            @click="hideRail"
          >
            <span :class="railIcons ? 'lg:sr-only' : ''">Скрыть</span>
          </UButton>
        </div>
      </div>
    </aside>

    <div class="flex min-w-0 flex-1 flex-col">
      <!-- Мобильная полоса (≤ 44px): меню, поиск, профиль. Названия раздела
           здесь нет — оно одно, в `h1` контента (задача `pages_single_title`). -->
      <div class="sticky top-0 z-30 flex h-11 shrink-0 items-center gap-1 border-b border-default bg-default px-2 lg:hidden">
        <UButton
          icon="i-lucide-menu"
          color="neutral"
          variant="ghost"
          size="lg"
          aria-label="Открыть меню"
          :aria-expanded="railOpen"
          aria-controls="app-rail"
          @click="railOpen = true"
        />

        <UButton
          icon="i-lucide-search"
          color="neutral"
          variant="ghost"
          size="lg"
          aria-label="Найти"
          aria-keyshortcuts="Meta+K"
          @click="paletteOpen = true"
        />

        <UDropdownMenu :items="accountMenu" :content="{ align: 'end' }" :ui="{ item: 'min-h-9' }">
          <!-- Триггер профиля — 36×36 (`size-9`), аватар внутри 32×32 (`size-8`).
               Паддинги `size="lg"` (px-3 py-2) сняты через `p-0`: иначе зона
               становилась 56×48 и вылезала за полосу 44px сверху и снизу. -->
          <UButton
            color="neutral"
            variant="ghost"
            size="lg"
            class="ml-auto size-9 p-0"
            :aria-label="`Меню профиля: ${user?.login ?? 'вы вошли'}`"
          >
            <span
              class="flex size-8 items-center justify-center rounded-full bg-elevated text-xs font-medium text-highlighted"
              aria-hidden="true"
            >
              {{ userInitial }}
            </span>
          </UButton>
        </UDropdownMenu>
      </div>

      <!-- Прокручивается содержимое; рейл остаётся на месте. Своих колонок у
           оболочки нет: раскладку раздела задаёт страница — так «Активность за
           неделю» появляется только там, где её вставила главная. -->
      <div class="flex min-w-0 flex-1 flex-col p-3.5 sm:p-4 lg:p-5">
        <main class="min-w-0 flex-1">
          <slot />
        </main>
      </div>
    </div>

    <AppCommandPalette v-model:open="paletteOpen" :groups="paletteGroups" />
  </div>
</template>
