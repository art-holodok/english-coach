<script setup lang="ts">
import {
  ACCENT_LABELS,
  FONT_LABELS,
  PALETTE_LABELS,
  PATTERN_LABELS,
} from '~/utils/theme-tune';

/**
 * AppearanceSummary — короткая сводка того, как приложение выглядит **сейчас**.
 *
 * Зачем нужна: блок «Внешний вид» на `/settings` был почти пустым (заголовок,
 * описание и одна кнопка) и занимал половину экрана. Сводка заполняет пустое
 * место ответом на вопрос «а что у меня включено», а менять вид по-прежнему
 * можно только в штатной панели (`ThemePanel`) — контролы здесь не дублируются
 * (D30: одна панель на приложение, сводка — только чтение).
 *
 * Почему сводка живая без запросов: `useThemeProfile` держит состояние в
 * `useState` (его заполняет SSR-плагин), а `effectiveTune` уже учитывает
 * черновик. Поэтому после закрытия панели значения обновляются сами — ни
 * `refresh()`, ни второго запроса здесь нет (его делает панель при открытии).
 *
 * Что показываем (по порядку чипов):
 *   - профиль — имя активного или «Чистые темы» (вид по умолчанию, не пустота);
 *   - тема — «Светлая»/«Тёмная» (из `useThemeMode`, одна и та же на сервере и
 *     клиенте, поэтому гидрация не расходится);
 *   - набор (`PALETTE_LABELS`), акцент, узор (если не «Нет»), «Стекло, NN%»
 *     (если включено; NN — прозрачность = 100 − плотность) и шрифт;
 *   - «черновик» — есть несохранённые правки, они уже применены, но на сервере
 *     их ещё нет.
 *
 * Подписи берутся **только** из `utils/theme-tune.ts` (те же, что в панели):
 * второй копии названий в продукте быть не должно — иначе «Дымка» в сводке и
 * «Дымка» в панели однажды разойдутся.
 *
 * Форма — чипы `flex flex-wrap`, а не таблица из шести строк: блок должен
 * остаться компактным (≤ ~180px на 1440), а на 390 — переноситься без
 * горизонтального скролла. Текстовые подписи (а не только цвет) держат контраст
 * по `DESIGN.md`: чипы читаются в обеих темах, размер — `text-sm` (14px), ниже
 * которого на этом экране текст не опускается (§3).
 */
const { activeProfile, effectiveTune, dirty } = useThemeProfile();
const { isDark } = useThemeMode();

/** Что реально нарисовано: черновик важнее сохранённого профиля (`useThemeProfile`). */
const tune = effectiveTune;

/** Профиль вида: имя активного или «чистые темы» продукта (дефолтный вид). */
const profileName = computed(() => activeProfile.value?.name ?? 'Чистые темы');

/** Тема — «Светлая»/«Тёмная» (подпись одна для сервера и клиента). */
const themeLabel = computed(() => (isDark.value ? 'Тёмная' : 'Светлая'));

const paletteLabel = computed(
  () => PALETTE_LABELS[tune.value.palette] ?? tune.value.palette,
);
const accentLabel = computed(() => ACCENT_LABELS[tune.value.accent] ?? tune.value.accent);
const patternLabel = computed(() => PATTERN_LABELS[tune.value.pattern] ?? tune.value.pattern);
const fontLabel = computed(() => FONT_LABELS[tune.value.font] ?? tune.value.font);

/** Чипы сводки: `title` — расшифровка для наведения и скринридера. */
const chips = computed<Array<{ key: string; title: string; value: string }>>(() => {
  const items: Array<{ key: string; title: string; value: string }> = [
    { key: 'profile', title: 'Профиль вида', value: profileName.value },
    { key: 'theme', title: 'Тема', value: themeLabel.value },
    { key: 'palette', title: 'Набор', value: paletteLabel.value },
    { key: 'accent', title: 'Основной цвет', value: accentLabel.value },
  ];

  if (tune.value.pattern !== 'none') {
    items.push({ key: 'pattern', title: 'Узор', value: patternLabel.value });
  }
  if (tune.value.glass) {
    items.push({
      key: 'glass',
      title: 'Стекло панелей',
      value: `Стекло, ${100 - tune.value.glassAlpha}%`,
    });
  }

  items.push({ key: 'font', title: 'Шрифт', value: fontLabel.value });
  return items;
});
</script>

<template>
  <!-- `role="group"` с именем: сводка — один смысловой блок, а не шесть разрозненных
       бейджей; имя читает скринридер и по нему же находит сводку e2e. -->
  <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Текущий вид">
    <UBadge
      v-for="chip in chips"
      :key="chip.key"
      color="neutral"
      variant="subtle"
      size="lg"
      class="max-w-full"
      :title="chip.title"
    >
      <!-- Длинное имя профиля переносится внутри чипа: на 390 подпись не режется. -->
      <span class="min-w-0 whitespace-normal">{{ chip.value }}</span>
    </UBadge>

    <!-- Несохранённые правки: применены к странице, но на сервере их ещё нет.
         Подпись словами, а не только цветом (`DESIGN.md` §2). -->
    <UBadge
      v-if="dirty"
      color="warning"
      variant="subtle"
      size="lg"
      title="Вид изменён, но не сохранён в профиль"
    >
      <span class="whitespace-normal">черновик</span>
    </UBadge>
  </div>
</template>
