<script setup lang="ts">
import {
  ACCENT_LABELS,
  BG_MODE_LABELS,
  FILL_LABELS,
  FONT_LABELS,
  PATTERN_LABELS,
  bgColorLabel,
  fillDensityOf,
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
 *   - акцент, заливка + плотность, фон (режим и то, что выбрано внутри), шрифт;
 *   - «черновик» — есть несохранённые правки, они уже применены, но на сервере
 *     их ещё нет.
 *
 * Подписи берутся **только** из `utils/theme-tune.ts` (те же, что в панели):
 * второй копии названий в продукте быть не должно — иначе «Ночь» в сводке и
 * «Ночь» в панели однажды разойдутся.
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

/** Тема — половина тюна: у заливки, цвета фона и узора значения раздельные. */
const themeLabel = computed(() => (isDark.value ? 'Тёмная' : 'Светлая'));

const accentLabel = computed(() => ACCENT_LABELS[tune.value.accent] ?? tune.value.accent);

/** Заливка текущей темы и её плотность: «Ночь, 100%» (ниже 100% — «стекло»). */
const fillLabel = computed(() => {
  const id = isDark.value ? tune.value.fill.dark : tune.value.fill.light;
  const label = FILL_LABELS[id] ?? id;
  return `${label}, ${fillDensityOf(tune.value, isDark.value)}%`;
});

/**
 * Фон: режим (`BG_MODE_LABELS`) и то, что выбрано внутри режима.
 *
 * У «холста темы» уточнять нечего, у остальных режимов подпись без второй части
 * ничего не говорит («Узор» — а какой?), поэтому цвет/узор/фото идут через
 * запятую теми же подписями, что в панели.
 */
const bgLabel = computed(() => {
  const current = tune.value;
  const mode = BG_MODE_LABELS[current.bg] ?? current.bg;

  let detail: string | null = null;
  if (current.bg === 'color') {
    const id = isDark.value ? current.bgColor.dark : current.bgColor.light;
    detail = bgColorLabel(id, isDark.value);
  } else if (current.bg === 'pattern' && current.pattern !== 'none') {
    // При узоре `none` слой не рисуется — уточнение не добавляем, чтобы не
    // писать «Фон: Узор, Нет».
    detail = PATTERN_LABELS[current.pattern] ?? current.pattern;
  } else if (current.bg === 'image' && current.photo) {
    detail = 'своё фото';
  }

  return detail ? `Фон: ${mode}, ${detail}` : `Фон: ${mode}`;
});

const fontLabel = computed(() => FONT_LABELS[tune.value.font] ?? tune.value.font);

/** Чипы сводки: `title` — расшифровка для наведения и скринридера. */
const chips = computed<Array<{ key: string; title: string; value: string }>>(() => [
  { key: 'profile', title: 'Профиль вида', value: profileName.value },
  { key: 'theme', title: 'Тема', value: themeLabel.value },
  { key: 'accent', title: 'Основной цвет', value: accentLabel.value },
  { key: 'fill', title: 'Заливка полей и её плотность', value: fillLabel.value },
  { key: 'bg', title: 'Фон', value: bgLabel.value },
  { key: 'font', title: 'Шрифт', value: fontLabel.value },
]);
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
