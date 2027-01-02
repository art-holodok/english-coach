<script setup lang="ts">
/**
 * /design — витрина дизайн-системы.
 *
 * Назначение: глазами проверить, что токены и компоненты выглядят одинаково
 * во всех состояниях и в обеих темах. Это «эталон»: если элемент на продуктовой
 * странице отличается от того, что здесь — расхождение ищется здесь, а не
 * точечно на экране.
 *
 * Правило: каждая новая вариация компонента сначала появляется тут.
 */
import { READER_DEFAULT_PREFS, type ReaderPrefs } from '~/composables/useReaderPrefs';
import type { BookListItem, ChapterRef } from '~/utils/reading';
import type {
  Lexeme,
  LexemeCandidateDraft,
  LexemeProgress,
  LexemeStatus,
} from '~/utils/lexemes';
import { CARDS_MODE_OPTIONS, type CardsMode } from '~/composables/useCardsMode';
import type { CardOption, ProductionGrade, QueueCard } from '~/utils/cards';
import type { WordLookupState } from '~/utils/lookup';
import type { LearnerProfile } from '~/utils/chat';
import {
  TTS_SPEED_MAX,
  TTS_SPEED_MIN,
  TTS_SPEED_STEP,
  formatTtsSpeed,
} from '~/utils/speech';
import type { ProgressOverview, ProgressTopic } from '~/utils/progress';
import { emptyPlanSkills } from '~/utils/planner';
import type { PlannerDay, PlannerGoal, PlannerPlan, PlannerProposal } from '~/utils/planner';
import { DICT_ATTRIBUTION } from '~/utils/stardict';
import type { TextbookBlankResult } from '~/utils/textbook';
import {
  SCENARIO_STAGE_HINTS,
  SCENARIO_STAGE_LABELS,
  type ScenarioItemView,
  type ScenarioStage,
} from '~/utils/scenario';
import {
  ACCENT_LABELS,
  PALETTES,
  PALETTE_DEFS,
  PALETTE_LABELS,
} from '~/utils/theme-tune';

definePageMeta({ layout: 'default', middleware: ['shell'] });

const { isDark } = useThemeMode();

const palette = [
  { name: 'primary', token: 'bg-primary', text: 'text-primary', soft: 'bg-primary/10 text-primary' },
  { name: 'success', token: 'bg-success', text: 'text-success', soft: 'bg-success/10 text-success' },
  { name: 'warning', token: 'bg-warning', text: 'text-warning', soft: 'bg-warning/10 text-warning' },
  { name: 'error', token: 'bg-error', text: 'text-error', soft: 'bg-error/10 text-error' },
  { name: 'info', token: 'bg-info', text: 'text-info', soft: 'bg-info/10 text-info' },
  { name: 'neutral', token: 'bg-inverted', text: 'text-highlighted', soft: 'bg-elevated text-muted' },
];

// Шкала текста (`DESIGN.md` §3): 20 / 16 / 14 / 12. Роль важнее размера:
// 16 — заголовок секции и заголовок строки списка, 14 — метаданные и пояснения
// (нижняя граница читаемого), 12 — только метки, бейджи, клавиши и тики осей.
const typeScale = [
  { cls: 'text-4xl font-semibold tracking-tight', label: 'text-4xl · публичная страница (лендинг)' },
  { cls: 'text-lg font-semibold tracking-tight sm:text-xl', label: 'text-lg · имя сущности (h1 вложенного экрана)' },
  { cls: 'text-base font-medium', label: 'text-base · заголовок секции и строки, основной текст' },
  { cls: 'text-sm text-muted', label: 'text-sm · метаданные, описания, пояснения (нижняя граница)' },
  { cls: 'text-xs uppercase tracking-wider text-muted', label: 'text-xs · метка-надзаголовок (и бейджи)' },
];

const buttonColors = ['primary', 'secondary', 'success', 'warning', 'error', 'info', 'neutral'] as const;
const buttonVariants = ['solid', 'outline', 'soft', 'subtle', 'ghost', 'link'] as const;

/* ── Наборы вида (задача 02): палитры, плотность заливки, узоры, акценты, шрифты ──
   Витрина показывает их собой: классы ставятся на образцы, а не на `<html>`,
   поэтому глобально ничего не включается. Значения (цвета, проценты) живут
   в токенах `main.css` («Наборы вида»), в разметке нет ни одного hex-цвета. */
const fillDensities = [
  { value: 100, label: '100%', glass: false, note: 'сплошная — дефолт продукта' },
  { value: 72, label: '72%', glass: true, note: 'стекло: размытие 24px' },
  { value: 18, label: '18%', glass: true, note: 'стекло: почти прозрачная' },
] as const;

const showcasePatterns = [
  { id: 'dots', label: 'Точки' },
  { id: 'grid', label: 'Сетка' },
  { id: 'diagonal', label: 'Диагональ' },
  { id: 'rings', label: 'Кольца' },
  { id: 'grain', label: 'Зерно' },
] as const;

/** Акценты: у каждого две пары текста, которые держит AA (`--accent-ink`/`--accent-solid`). */
const showcaseAccents = [
  { id: 'indigo', label: 'Индиго' },
  { id: 'teal', label: 'Бирюзовый' },
  { id: 'green', label: 'Зелёный' },
  { id: 'brown', label: 'Коричневый' },
  { id: 'orange', label: 'Оранжевый' },
] as const;

const showcaseFonts = [
  { id: 'rubik', label: 'Rubik', note: 'продуктовый (--font-sans)' },
  { id: 'manrope', label: 'Manrope', note: 'кандидат' },
  { id: 'nunito', label: 'Nunito Sans', note: 'кандидат' },
  { id: 'jakarta', label: 'Plus Jakarta Sans', note: 'кандидат' },
] as const;

/** Прозрачность узора на образце: дефолт продукта — 0 (слой не рисуется). */
const showcasePatternOpacity = '0.35';

/**
 * Палитры (курируемые наборы вида): образец для текущей темы — холст
 * с тонировкой, поверхность с заливкой и допустимые акценты. Подписи и сами
 * пары берутся из `utils/theme-tune.ts`, второй копии таблицы на витрине нет.
 */
const showcasePalettes = computed(() => {
  const side = isDark.value ? 'dark' : 'light';
  return PALETTES.map((id) => {
    const def = PALETTE_DEFS[id];
    const fill = def.fill[side];
    const wash = def.wash[side];
    return {
      id,
      label: PALETTE_LABELS[id] ?? def.label,
      fillClass: fill && fill !== 'theme' ? `fill-${fill}` : '',
      washClass: wash ? `wash-${wash}` : '',
      accents: def.accents.map((accentId) => ({
        id: accentId,
        label: ACCENT_LABELS[accentId] ?? accentId,
      })),
    };
  });
});

const demoUser = reactive({ login: 'student', password: 'secret', role: 'user' });
const roleItems = [
  { label: 'Пользователь', value: 'user' },
  { label: 'Администратор', value: 'admin' },
];
const demoLoading = ref(false);
const demoChecked = ref(true);

/* ── Библиотека чтения: образцы для «Чтения» ──────────────────────────────
   Настройки чтения здесь живут в локальном ref, а не в cookie: витрина
   показывает вид панели и не должна менять настоящие предпочтения читалки. */
const demoBookRead: BookListItem = {
  id: 1,
  title: 'The Old Man and the Sea',
  author: 'Ernest Hemingway',
  format: 'epub',
  chapters: 24,
  percent: 42.5,
  chapterIndex: 10,
  createdAt: '2026-11-20T09:00:00.000Z',
  updatedAt: '2026-12-01T18:20:00.000Z',
};

const demoBookNew: BookListItem = {
  ...demoBookRead,
  id: 2,
  title: 'Animal Farm',
  author: 'George Orwell',
  format: 'fb2',
  chapters: 10,
  percent: 0,
  chapterIndex: 0,
};

const readerPrefs = ref<ReaderPrefs>({ ...READER_DEFAULT_PREFS });

const demoChapters: ChapterRef[] = [
  { index: 0, title: 'Chapter One' },
  { index: 1, title: 'Chapter Two' },
  { index: 2, title: '' },
];

const demoChapterIndex = ref(1);

const demoChapterHtml =
  '<h2>Chapter Two</h2>'
  + '<p>He was an old man who fished alone in a skiff in the Gulf Stream and he had gone '
  + 'eighty-four days now without taking a fish. <em>Eighty-four</em> days.</p>'
  + '<blockquote><p>“Everything about him was old except his eyes.”</p></blockquote>'
  + '<p>The boy loved him, and the old man trusted the sea.</p>'
  + '<ul><li>first</li><li>second</li></ul>';

/* ── Слово в контексте: образцы поповера перевода ──────────────────────────
   Состояния одинаковые везде: загрузка словаря, перевод найден, не найден,
   слово уже в словаре. Ниже — перевод предложения (LLM, `POST /api/translate`):
   оригинал, скелетон, готовый перевод и ошибка с «Повторить». Сам поповер
   ничего не запрашивает: состояние приходит пропсами, действие — эмитом.

   Абзац переводится своей кнопкой у абзаца (см. «Оглавление и текст главы»
   выше): кнопка появляется при наведении/фокусе на десктопе и всегда видна на
   телефоне, перевод показывается под абзацем.

   Разметка в данных — только разрешённые санитайзером теги и без атрибутов
   (`sanitizeDictHtml` снимает `style`/`class`): внешний вид статьи задаётся
   правилами `.dict-article` в `ReadingWordPopover` на токенах.

   Сохранённый перевод (`lexemes.translation`) — уже обычный текст: в словарь
   пишется компактная выжимка статьи (`compactDictTranslation`), а не её HTML.
   В поповере он ограничен тремя строками с кнопкой «Показать полностью» —
   иначе длинный перевод многозначного слова снова растягивает шит на весь
   экран. Оба варианта (короткий и длинный) есть ниже. */
/** Образец перевода предложения: обычный текст, без markdown и кавычек-оберток. */
const demoSentenceTranslation = 'Он умело владел топором.';

const demoDictHtml =
  '<div>/wiːld/</div><div><i>v.</i> '
  + '<b>владе́ть, ору́довать</b> <span>— To handle with skill and ease.</span></div>';

/** Слово без единой оценки: прогресс нулевой, карточки ещё не спрашивали. */
const NEW_PROGRESS: LexemeProgress = {
  status: 'new',
  wordTrState: 'new',
  trWordState: 'new',
  nextDueAt: null,
  maxIntervalDays: 0,
  reviews: 0,
  lastReviewedAt: null,
};

/**
 * Образец слова: поля, которых нет в конкретном примере, получают безопасные
 * значения. Так витрина не разъезжается с типом `Lexeme`, когда в API добавляется
 * поле: правится одна фабрика, а не каждая карточка раздела.
 */
function demoLexemeOf(patch: Partial<Lexeme> & { id: number; text: string }): Lexeme {
  return {
    translation: null,
    context: '',
    source: 'book',
    sourceBookId: null,
    bookId: null,
    bookTitle: null,
    sourceChapterIndex: 0,
    sourceOffset: 0,
    status: 'new',
    createdAt: '2026-12-02T09:00:00.000Z',
    progress: { ...NEW_PROGRESS },
    recentReviews: [],
    ...patch,
  };
}

const demoLexeme: Lexeme = demoLexemeOf({
  id: 1,
  text: 'wielded',
  translation: 'владе́ть, ору́довать; вла́ствовать, облада́ть',
  context: 'He wielded the axe with skill.',
  sourceBookId: 1,
  bookId: 1,
  bookTitle: 'The Old Man and the Sea',
  sourceOffset: 42,
});

/** Многозначное слово: в переводе больше трёх строк — видно обрезку и раскрытие. */
const demoLongLexeme: Lexeme = demoLexemeOf({
  id: 2,
  text: 'right',
  translation:
    'пра́во; пра́во, права́; пра́вый; исправля́ть, испра́вить, поправля́ть, попра́вить; '
    + 'выпрямля́ть, вы́прямить; выровниться; пра́вильный, пра́вый, прямо́й; подходя́щий; '
    + 'здо́ро́вый; перпендикуля́рный, прямо́й; спра́ва',
  context: 'He had every right to be angry.',
  sourceBookId: 1,
  bookId: 1,
  bookTitle: 'The Old Man and the Sea',
  sourceOffset: 120,
  createdAt: '2026-12-02T09:05:00.000Z',
});

/* ── Словарь: образцы строки слова, бейджей статусов и формы ───────────────
   Строка словаря — новый элемент дизайн-системы (задача `cards_intake_and_list`).
   Статус слова считает сервер из карточек, поэтому в образцах он задан явно:
   «новое» — ни одной оценки, «в повторении» — оценки есть, интервал короче
   21 дня, «освоено» — интервал дошёл до зрелого. Раскрытая строка — тот же
   элемент в состоянии детали: контекст целиком, источник со ссылкой на книгу,
   история оценок и действия. */
const demoNewWord: Lexeme = demoLexemeOf({
  id: 3,
  text: 'look forward to',
  translation: 'ждать с нетерпением',
  context: 'I look forward to hearing from you.',
  source: 'manual',
  createdAt: '2026-12-03T08:00:00.000Z',
});

const demoLearningWord: Lexeme = demoLexemeOf({
  id: 4,
  text: 'the gist of the story',
  translation: 'суть истории',
  context: 'The gist of the story is that the old man never gave up.',
  source: 'manual',
  status: 'learning',
  createdAt: '2026-11-28T08:00:00.000Z',
  progress: {
    status: 'learning',
    wordTrState: 'review',
    trWordState: 'learning',
    nextDueAt: '2026-12-06T09:00:00.000Z',
    maxIntervalDays: 3,
    reviews: 4,
    lastReviewedAt: '2026-12-03T18:20:00.000Z',
  },
  recentReviews: [
    { reviewedAt: '2026-12-03T18:20:00.000Z', rating: 'good', direction: 'word_tr', mode: 'self' },
    { reviewedAt: '2026-12-01T09:10:00.000Z', rating: 'hard', direction: 'tr_word', mode: 'choice' },
    { reviewedAt: '2026-11-29T20:05:00.000Z', rating: 'again', direction: 'word_tr', mode: 'self' },
  ],
});

const demoMatureWord: Lexeme = demoLexemeOf({
  id: 5,
  text: 'gist',
  translation: 'суть, смысл',
  context: 'I got the gist of it.',
  sourceBookId: 1,
  bookId: 1,
  bookTitle: 'The Old Man and the Sea',
  sourceChapterIndex: 2,
  sourceOffset: 318,
  status: 'mature',
  createdAt: '2026-11-02T08:00:00.000Z',
  progress: {
    status: 'mature',
    wordTrState: 'review',
    trWordState: 'review',
    nextDueAt: '2027-01-05T09:00:00.000Z',
    maxIntervalDays: 34,
    reviews: 9,
    lastReviewedAt: '2026-12-02T09:00:00.000Z',
  },
  recentReviews: [
    { reviewedAt: '2026-12-02T09:00:00.000Z', rating: 'good', direction: 'tr_word', mode: 'self' },
    { reviewedAt: '2026-11-20T09:00:00.000Z', rating: 'easy', direction: 'word_tr', mode: 'self' },
  ],
});

/** Порядок бейджей статусов на витрине — от нового к зрелому. */
const demoStatuses: LexemeStatus[] = ['new', 'learning', 'mature'];

/** Счётчики словаря для образца заголовка `/dictionary`. */
const demoDictionaryCounts = [
  { label: 'Всего', value: 24 },
  { label: 'Новые', value: 11 },
  { label: 'В повторении', value: 9 },
  { label: 'Освоенные', value: 4 },
];

/* ── Карточки повторения: образцы для экрана /cards ────────────────────────
   Одна и та же карточка в двух видах: лицо (вопрос) и оборот (ответ +
   предложение-контекст), четыре кнопки оценки с интервалами FSRS (их считает
   сервер) и четыре варианта ответа — до и после выбора. Состояние выбора здесь
   локальное: витрина показывает вид и не делает запросов. */
const demoOptions: CardOption[] = [
  { rating: 'again', dueAt: '2026-12-03T12:10:00.000Z', label: 'через 10 мин', scheduledDays: 0.007 },
  { rating: 'hard', dueAt: '2026-12-04T02:00:00.000Z', label: 'через 14 ч', scheduledDays: 0.6 },
  { rating: 'good', dueAt: '2026-12-06T09:00:00.000Z', label: 'через 3 дня', scheduledDays: 3 },
  { rating: 'easy', dueAt: '2026-12-20T09:00:00.000Z', label: 'через 17 дней', scheduledDays: 17 },
];

const demoQueueCard: QueueCard = {
  id: 1,
  direction: 'word_tr',
  state: 'review',
  lexeme: {
    text: 'wielded',
    translation: 'владеть, орудовать',
    context: 'He wielded the axe with skill.',
  },
  choices: ['владеть, орудовать', 'лодка', 'доверие', 'топор'],
  options: demoOptions,
};

const demoChoiceChosen = ref<string | null>(null);

/* Продукция (D26): ответ владельца и готовый разбор модели. Проверки на витрине
   нет (кнопка ничего не отправляет): показываем вид результата — близость
   словами, обратную связь и список ошибок «тема · как было → как надо». */
const demoCardsMode = ref<CardsMode>('production');
const demoProductionAnswer = ref('money you borrow from a bank to buy a house');

const demoProductionGrade: ProductionGrade = {
  suggestedRating: 'good',
  closeness: 0.8,
  feedback: 'Мысль верная: это действительно заём на покупку жилья. Замените borrow на take out — так говорят про ипотеку.',
  errors: [
    {
      topicCode: 'collocations',
      excerpt: 'borrow from a bank',
      correction: 'take out a loan from a bank',
      confidence: 0.8,
    },
  ],
};

/** Подписи тем к образцу: на витрине справочник не запрашивается. */
const demoTopicLabels: Record<string, string> = { collocations: 'словосочетания' };

/* ── Занятия с репетитором: образцы ленты, композера и профиля ─────────────
   Новые элементы раздела «Занятия» (задача `chat_sessions_profile`). Витрина
   показывает вид, а не поведение: стрима здесь нет, `demoChatDraft` — локальная
   строка, форма профиля ничего не сохраняет (её события не обрабатываются). */
const demoChatDraft = ref('');
/** Озвучка (12.2): ползунок скорости на витрине — локальный, ничего не сохраняет. */
const demoTtsSpeed = ref(1);

const demoChatUserMessage = 'I want to discuss my progress. Last week I read a book in English.';

const demoChatAnswer = [
  'Хороший прогресс: **вы прочитали книгу целиком** — это уже уверенный B1.',
  '',
  'Что поправить в этой фразе:',
  '',
  '- *I read a book* — верно, если книга закончена; точнее будет `I finished a book`;',
  '- артикль не нужен: «in English» — так и есть.',
  '',
  'Давайте попробуем: *What was the hardest chapter, and why?*',
].join('\n');

const demoChatInterrupted = [
  'Сначала разберём первое предложение: **I want to discuss my progress** — здесь',
  'всё верно, только «progress» лучше не считать исчисляемым: *my progress*, без',
  'артикля. Дальше посмотрим на время: *last week I read* — правильно, но если',
  'хотите подчеркнуть результат, скажите `I have read`.',
].join('\n');

const demoProfile: LearnerProfile = {
  id: 1,
  level: 'B1',
  levelHistory: [
    { level: 'B1', confirmedAt: '2026-12-02T09:00:00.000Z', note: 'задано вручную' },
  ],
  goals: ['сдать IELTS 6.5', 'свободно говорить на встречах'],
  errors: [
    { kind: 'артикли', example: 'I go to the school', lastSeen: '2026-12-02T09:00:00.000Z' },
    {
      kind: 'Present Perfect',
      example: 'I live here since 2019',
      lastSeen: '2026-12-01T18:00:00.000Z',
    },
  ],
  method: { notes: 'Меньше грамматики, больше разговора; 3–5 новых слов за сообщение' },
  updatedAt: '2026-12-02T09:00:00.000Z',
};

/* Лексика из занятия (кнопка в шапке занятия): список кандидатов с чекбоксами.
   Витрина показывает вид, а не поведение: сохранение здесь не работает — слова
   не уходят в API, тоста тоже нет. */
const demoExtractionCandidates = ref<LexemeCandidateDraft[]>([
  {
    text: 'look forward to',
    translation: 'с нетерпением ждать',
    context: 'I look forward to our next lesson.',
    exists: false,
    deleted: false,
    selected: true,
  },
  {
    text: 'get the hang of',
    translation: 'освоиться, наловчиться',
    context: 'It took me a week to get the hang of the new editor.',
    exists: false,
    deleted: false,
    selected: true,
  },
  {
    text: 'on purpose',
    translation: 'нарочно',
    context: 'Did you say that on purpose?',
    exists: false,
    deleted: true,
    selected: true,
  },
  {
    text: 'besides',
    translation: 'кроме того',
    context: 'Besides, I had no time for it.',
    exists: true,
    deleted: false,
    selected: false,
  },
]);

/* ── Прогресс и отработки: образцы экрана /progress и задания ─────────────
   Новые элементы (задача `progress_and_error_drills`): карточка темы в трёх
   статусах, спарклайн, сводка навыков, пример из журнала и экран задания.
   Статус — слово и нейтральный бейдж: проблемная тема выделена акцентом, а не
   красным («без красных двоек», D29). Действия на витрине не работают:
   `demoDrillDraft` — локальная строка, ссылки ведут на настоящие экраны. */
function demoProgressTopic(patch: Partial<ProgressTopic> & { code: string; labelRu: string }): ProgressTopic {
  return {
    weight: 3,
    events: 0,
    confidentEvents: 0,
    per100Words: 0,
    currentPer100Words: 0,
    previousPer100Words: 0,
    trend: 'flat',
    status: 'improving',
    lastSeen: null,
    closedAt: null,
    sparkline: [0, 0, 0, 0, 0, 0, 0, 0],
    ...patch,
  };
}

const demoProgressProblem = demoProgressTopic({
  code: 'articles',
  labelRu: 'Артикли',
  weight: 4,
  events: 9,
  confidentEvents: 7,
  per100Words: 4.1,
  currentPer100Words: 4.1,
  previousPer100Words: 2.3,
  trend: 'up',
  status: 'problem',
  lastSeen: '2026-12-03T18:20:00.000Z',
  sparkline: [1.2, 1.8, 2.4, 2.1, 3.0, 3.4, 3.8, 4.1],
});

const demoProgressImproving = demoProgressTopic({
  code: 'prepositions',
  labelRu: 'Предлоги',
  weight: 4,
  events: 5,
  confidentEvents: 4,
  per100Words: 2.3,
  currentPer100Words: 2.3,
  previousPer100Words: 4.1,
  trend: 'down',
  lastSeen: '2026-12-01T09:10:00.000Z',
  sparkline: [4.1, 3.9, 3.6, 3.2, 3.0, 2.7, 2.5, 2.3],
});

const demoProgressClosed = demoProgressTopic({
  code: 'spelling',
  labelRu: 'Орфография',
  weight: 2,
  events: 3,
  confidentEvents: 2,
  per100Words: 1.1,
  currentPer100Words: 0,
  previousPer100Words: 1.1,
  trend: 'down',
  status: 'closed',
  lastSeen: '2026-11-28T08:00:00.000Z',
  closedAt: '2026-12-02T19:00:00.000Z',
  sparkline: [2.2, 1.9, 1.6, 1.4, 1.1, 0.8, 0.3, 0],
});

const demoProgressOverview: ProgressOverview = {
  level: {
    overall: 'B1',
    grammar: 58,
    vocabulary: 64,
    writing: 52,
    history: [],
    change: { grammar: 3, vocabulary: 1, writing: null },
  },
  focus: [
    {
      code: 'articles',
      labelRu: 'Артикли',
      per100Words: 4.1,
      trend: 'up',
      events: 7,
      lastSeen: '2026-12-03T18:20:00.000Z',
    },
  ],
  weekly: [],
  totals: { events: 17, sessions: 6, words: 1840, lexemes: 24, weekEvents: 5 },
  topics: [demoProgressProblem, demoProgressImproving, demoProgressClosed],
  windowDays: 30,
};

/** Задание на витрине: поле ввода живёт локально, проверки нет. */
const demoDrillDraft = ref('');

/* ── Упражнения на чанках (этап 7; с шага 10.1 — четвёртый режим «Карточек»):
   задания по примитивам и разбор.
   Данные — как в `GET /api/exercises/daily`: правильного ответа в задании нет,
   поэтому и на витрине проверки нет — только вид четырех рендереров. */
const demoExerciseChoice: { question: string; options: string[] } = {
  question: 'Как это по-английски: «излучать»?',
  options: ['emit', 'admit', 'omit', 'submit'],
};
const demoExerciseChoiceValue = ref('');

const demoExerciseMask: { before: string; after: string; options: string[]; hint: string } = {
  before: 'The lamp',
  after: 'a soft light.',
  options: ['emits', 'admits', 'omits', 'submits'],
  hint: 'излучать',
};
const demoExerciseMaskValue = ref('');

const demoExerciseTyping: { question: string } = {
  question: 'Напишите по-английски: «излучать»',
};
const demoExerciseTypingValue = ref('');

const demoExerciseOrderWords = ['doctor', 'She', 'a', 'is'];
const demoExerciseOrderValue = ref('She is');

/* ── Учебниковые упражнения (Мёрфи, D32, шаг 10.2b) ───────────────────────
   Образцы экрана `/exercises/:id`: строка с пропуском-инпутом, банк слов и
   пропуски-слоты в трёх состояниях (обычный / выбранный / заполненный) и разбор
   верно/неверно. Проверки на витрине нет: поле живёт в локальном ref, слоты
   ничего не отправляют, а вердикт разбора задан явно — ровно так его присылает
   `POST /api/textbook-exercises/:id/attempt`. */
const demoTextbookTypingSegments = ['I ', ' to the shop every morning.'];
const demoTextbookTypingAnswers = ref(['']);

const demoTextbookBankWords = ['go', 'goes', 'going', 'went', 'gone'];

const demoTextbookSlotSegments = ['Yesterday I ', ' to the shop.'];
const demoTextbookSlotEmpty = ref(['']);
const demoTextbookSlotTarget = ref(['']);
const demoTextbookSlotFilled = ref(['went']);

const demoTextbookReviewSegments = ['Yesterday I ', ' to the shop and ', ' a new book.'];
const demoTextbookReviewAnswers = ['went', 'buy'];
const demoTextbookReviewResults: TextbookBlankResult[] = [
  { index: 0, given: 'went', correct: true, expected: 'went' },
  { index: 1, given: 'buy', correct: false, expected: 'bought' },
];

/* ── Конструктор сценария (D32, этап 10.3) ──────────────────────────────
   Витрина показывает карточку этапов, чипы чанков (отмеченный и нет) и
   состояние семантической проверки: верно по смыслу и деградация модели.
   Данные демонстрационные, запросов нет. */
const demoScenarioStages: ScenarioStage[] = [
  {
    type: 'bank_fill',
    instruction: 'Вставьте пропущенные слова из банка.',
    bank: ['look forward to', 'relax'],
  },
  { type: 'chunk_pick', instruction: 'Отметьте незнакомые чанки.' },
  { type: 'chunk_gap', instruction: 'Впишите отмеченные чанки по памяти.' },
];

const demoScenarioPickItem: ScenarioItemView = {
  id: 'i1',
  text: 'I look forward to the weekend because I can relax.',
  segments: ['I ', ' the weekend because I can relax.'],
  chunks: [
    { id: 'c1', text: 'look forward to', start: 2, end: 17 },
    { id: 'c2', text: 'the weekend', start: 21, end: 32 },
  ],
};
const demoScenarioSelected = ref(['c1']);

function demoToggleChunk(chunkId: string): void {
  demoScenarioSelected.value = demoScenarioSelected.value.includes(chunkId)
    ? demoScenarioSelected.value.filter((id) => id !== chunkId)
    : [...demoScenarioSelected.value, chunkId];
}

/** Пример из журнала ошибок — тот же вид, что в детали темы. */
const demoErrorEvent = {
  excerpt: 'I go to the school every morning.',
  correction: 'I go to school every morning.',
  source: 'chat',
  createdAt: '2026-12-03T18:20:00.000Z',
};

const demoWordStates: { label: string; state: WordLookupState; note: string }[] = [
  { label: 'Загрузка', state: 'loading', note: 'скелетон той же формы, что и статья' },
  { label: 'Перевод найден', state: 'found', note: 'headword + часть речи + русский перевод' },
  { label: 'Не найдено', state: 'notfound', note: '«не найдено», а не пустой поповер' },
  { label: 'Ошибка', state: 'error', note: 'UAlert + кнопка «Повторить»' },
];

/* ── «План»: недельный график с двумя показателями (этап 8.1) ─────────────
   Демо-неделя: пустой день, ровные дни и всплеск — видно и «нули», и разницу
   масштабов двух метрик (у каждой своя шкала). На витрине ничего не считается
   и никуда не уходит: компонент — только представление, данные — проп `days`. */
const demoPlanDays: PlannerDay[] = [
  { date: '2026-12-09', intensity: 0, seconds: 0, byModule: { cards: 0, exercises: 0, essays: 0, chat: 0, drills: 0, reading: 0 } },
  { date: '2026-12-10', intensity: 18, seconds: 660, byModule: { cards: 10, exercises: 0, essays: 0, chat: 8, drills: 0, reading: 0 } },
  { date: '2026-12-11', intensity: 36.5, seconds: 1320, byModule: { cards: 12, exercises: 10, essays: 4.5, chat: 8, drills: 0, reading: 2 } },
  { date: '2026-12-12', intensity: 8, seconds: 300, byModule: { cards: 0, exercises: 0, essays: 0, chat: 0, drills: 8, reading: 0 } },
  { date: '2026-12-13', intensity: 54, seconds: 1980, byModule: { cards: 22, exercises: 20, essays: 10, chat: 0, drills: 0, reading: 2 } },
  { date: '2026-12-14', intensity: 12, seconds: 420, byModule: { cards: 4, exercises: 0, essays: 0, chat: 0, drills: 8, reading: 0 } },
  { date: '2026-12-15', intensity: 26, seconds: 900, byModule: { cards: 6, exercises: 10, essays: 0, chat: 10, drills: 0, reading: 0 } },
];

const demoPlanEmptyDays: PlannerDay[] = demoPlanDays.map((day) => ({
  ...day,
  intensity: 0,
  seconds: 0,
  byModule: { cards: 0, exercises: 0, essays: 0, chat: 0, drills: 0, reading: 0 },
}));

/** Цель для витрины: форма в режиме `demo` ничего не отправляет на сервер. */
const demoPlanGoal: PlannerGoal = {
  dailyIntensity: 60,
  mix: { cards: 35, exercises: 25, essays: 15, chat: 15, reading: 10 },
};
const demoPlanNoGoal: PlannerGoal = {
  dailyIntensity: 0,
  mix: { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 },
};

/* ── «План»: анкета «зачем вы учите язык» и карточка предложения (этап 8.2) ──
   Витрина показывает те же состояния, что на `/plan`: пустая анкета, заполненная
   и карточка предложения модели. Оба блока — только представление: в режиме
   `demo` запросов нет (анкета ничего не сохраняет, модель не зовётся). */
const demoPlanProposal: PlannerProposal = {
  dailyIntensity: 40,
  mix: { cards: 35, exercises: 25, essays: 15, chat: 15, reading: 10 },
  rationale:
    'За две недели вы занимались 9 дней из 14 и в среднем набирали 18 баллов в день. Начинать с 40 баллов и упора на разговор — посильный шаг к цели, а не рывок.',
  generatedAt: '2026-12-16T09:00:00.000Z',
};

const demoPlanEmpty: PlannerPlan = { kind: null, skills: emptyPlanSkills(), proposed: null };

const demoPlanFilled: PlannerPlan = {
  kind: 'level_up',
  targetLevel: 'B2',
  deadline: '2026-03-15',
  minutesPerDay: 20,
  skills: { vocabulary: 4, grammar: 7, speaking: 9, writing: 2, reading: 5, listening: 8 },
  proposed: demoPlanProposal,
};
</script>

<template>
  <div class="space-y-10 px-4 py-10 sm:px-6">
    <header class="space-y-2">
      <p class="text-xs uppercase tracking-wider text-muted">Дизайн-система</p>
      <h1 class="text-3xl font-semibold tracking-tight text-highlighted">Витрина компонентов</h1>
      <p class="max-w-2xl text-sm text-muted">
        Все элементы собраны из Nuxt UI и наших токенов. Светлая и тёмная темы,
        состояния и размеры — в одном месте. Если что-то на продуктовой странице
        выглядит иначе, чем здесь, — это дефект, а не «так задумано».
      </p>
      <div class="flex items-center gap-3 pt-2">
        <ThemeToggle />
        <span class="text-xs text-muted">
          Тема: {{ isDark ? 'тёмная' : 'светлая' }} — переключатель один на всё приложение,
          контраст текста проверяем в обоих режимах
        </span>
      </div>
    </header>

    <!-- Цвета -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Цветовые роли</h2>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div v-for="c in palette" :key="c.name" class="rounded-xl border border-default p-3">
          <div class="h-12 rounded-lg" :class="c.token" />
          <p class="mt-2 text-xs font-medium text-highlighted">{{ c.name }}</p>
          <p class="text-xs text-muted">{{ c.token }}</p>
        </div>
      </div>
      <p class="text-xs text-muted">
        В коде используются только роли (primary/success/error), не hex-значения.
      </p>
    </section>

    <!-- Типографика -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Типографика</h2>
      <div class="space-y-3 rounded-xl border border-default p-5">
        <p v-for="t in typeScale" :key="t.label" :class="t.cls">{{ t.label }}</p>
        <p class="text-sm text-muted">
          Шрифт интерфейса — Manrope (самохостинг). Межстрочный интервал и вес
          подобраны под чтение на телефоне: 16px базовый, 1.5 интерлиньяж.
        </p>
      </div>
    </section>

    <!-- Кнопки -->
    <section class="space-y-4">
      <h2 class="text-lg font-medium text-highlighted">Кнопки</h2>

      <div class="space-y-2">
        <p class="text-xs uppercase tracking-wider text-muted">Цвета · variant=solid</p>
        <!-- Образцы цветов и вариантов — `size="md"` (32px), поэтому на телефоне
             зону добираем `max-lg:min-h-9` до 36px (`DESIGN.md` §5). Ряд
             «Размеры и состояния» с `xs`/`sm`/`xl` — намеренная демонстрация
             шкалы размеров, его не трогаем. -->
        <div class="flex flex-wrap gap-2">
          <UButton v-for="c in buttonColors" :key="c" :color="c" class="max-lg:min-h-9">{{ c }}</UButton>
        </div>
      </div>

      <div class="space-y-2">
        <p class="text-xs uppercase tracking-wider text-muted">Варианты · color=primary</p>
        <div class="flex flex-wrap gap-2">
          <UButton v-for="v in buttonVariants" :key="v" :variant="v" class="max-lg:min-h-9">{{ v }}</UButton>
        </div>
      </div>

      <div class="space-y-2">
        <p class="text-xs uppercase tracking-wider text-muted">Размеры и состояния</p>
        <div class="flex flex-wrap items-center gap-2">
          <UButton size="xs">xs</UButton>
          <UButton size="sm">sm</UButton>
          <UButton size="md">md</UButton>
          <UButton size="lg">lg</UButton>
          <UButton size="xl">xl</UButton>
          <UButton icon="i-lucide-plus">С иконкой</UButton>
          <UButton icon="i-lucide-download" loading>Загрузка</UButton>
          <UButton disabled>Недоступна</UButton>
        </div>
        <p class="text-xs text-muted">
          Высота кликабельной зоны ≥ 36px на телефоне; фокус с клавиатуры виден всегда (Tab).
        </p>
      </div>
    </section>

    <!-- Поля и формы -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Формы</h2>
      <div class="grid gap-4 rounded-xl border border-default p-5 md:grid-cols-2">
        <UFormField label="Логин" name="demo-login" required description="Латиница, без пробелов">
          <UInput v-model="demoUser.login" placeholder="student" icon="i-lucide-user" class="w-full" />
        </UFormField>

        <UFormField label="Пароль" name="demo-password" required>
          <UInput v-model="demoUser.password" type="password" icon="i-lucide-lock" class="w-full" />
        </UFormField>

        <UFormField label="Роль" name="demo-role">
          <USelect v-model="demoUser.role" :items="roleItems" class="w-full" />
        </UFormField>

        <UFormField label="С ошибкой" name="demo-error" error="Обязательное поле">
          <UInput placeholder="не заполнено" class="w-full" />
        </UFormField>

        <div class="md:col-span-2">
          <UCheckbox v-model="demoChecked" label="Запомнить меня" />
        </div>

        <div class="md:col-span-2">
          <UButton :loading="demoLoading" @click="demoLoading = !demoLoading">
            Проверить состояние загрузки
          </UButton>
        </div>
      </div>
    </section>

    <!-- Обратная связь -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Сообщения, бейджи, скелетоны</h2>
      <div class="grid gap-3 md:grid-cols-2">
        <UAlert color="info" variant="soft" icon="i-lucide-info" title="Подсказка" description="Текст пояснения к действию." />
        <UAlert color="success" variant="soft" icon="i-lucide-circle-check" title="Сохранено" description="Изменения применены." />
        <UAlert color="warning" variant="soft" icon="i-lucide-triangle-alert" title="Внимание" description="Действие необратимо." />
        <UAlert color="error" variant="soft" icon="i-lucide-circle-alert" title="Ошибка" description="Не удалось выполнить запрос." />
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <UBadge color="primary" variant="soft">новое</UBadge>
        <UBadge color="success" variant="soft">готово</UBadge>
        <UBadge color="warning" variant="soft">ожидает</UBadge>
        <UBadge color="error" variant="soft">ошибка</UBadge>
        <UBadge color="neutral" variant="subtle">черновик</UBadge>
      </div>

      <div class="grid gap-3 sm:grid-cols-3">
        <USkeleton class="h-20 rounded-xl" />
        <USkeleton class="h-20 rounded-xl" />
        <USkeleton class="h-20 rounded-xl" />
      </div>
      <p class="text-xs text-muted">
        Правило: пока данные грузятся — скелетон той же формы, что и контент
        (не спиннер в пустоте).
      </p>
    </section>

    <!-- Поверхности из макета /preview: панель экрана и строка внутри неё. -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Поверхности</h2>
      <p class="max-w-2xl text-sm text-muted">
        Панель экрана — <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">surface-panel</code>
        (радиус 28px, граница 70%, световая грань сверху), строка внутри —
        <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">surface-row</code> (16px).
        Значения живут в токенах `main.css`, экран цветов не задаёт.
      </p>
      <div class="surface-panel grid gap-3 p-4 sm:grid-cols-2">
        <div class="surface-row p-4">
          <p class="text-sm font-medium text-highlighted">Строка внутри панели</p>
          <p class="mt-1 text-xs text-muted">Поле, пример фразы, образец — та же семья, но тоньше.</p>
        </div>
        <div class="p-4">
          <p class="text-sm font-medium text-highlighted">Панель без строки</p>
          <p class="mt-1 text-xs text-muted">Только граница и радиус: панель не темнее холста.</p>
        </div>
      </div>

      <!-- Строка-ссылка: наведите мышью — подсветка одна и та же в обеих темах. -->
      <div class="surface-panel space-y-2 p-4">
        <p class="text-sm font-medium text-highlighted">Строка с ховером</p>
        <p class="text-xs text-muted">
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">surface-hover</code>
          — подсветка наведения отдельным токеном: `hover:bg-elevated/60` на белой панели
          почти не виден, а `bg-elevated` в тёмной теме совпадает с цветом панели.
        </p>
        <NuxtLink
          to="/dictionary"
          class="surface-row surface-hover flex items-center justify-between gap-3 px-3 py-2 text-sm text-highlighted"
        >
          <span>Строка списка — нажмите или наведите</span>
          <UIcon name="i-lucide-chevron-right" class="size-4 shrink-0 text-muted" aria-hidden="true" />
        </NuxtLink>
      </div>

      <!--
        Курируемые палитры: связывают заливку поверхностей, тонировку холста и
        допустимые акценты для светлой и тёмной темы. Акцент профиля — только из
        списка набора; образец показывает набор для текущей темы.
      -->
      <div class="rounded-xl border border-default p-4">
        <p class="text-sm font-medium text-highlighted">Палитры: 6 курируемых наборов</p>
        <p class="mt-1 max-w-2xl text-xs text-muted">
          Палитра сама задаёт пару «заливка + тонировка холста» для обеих тем и
          список допустимых акцентов (кружки на плитке). Новых цветов сверх
          существующих классов
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">fill-*</code>,
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">wash-*</code> и
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">accent-*</code>
          нет: значения взяты из шкал Radix Colors (поверхности и холсты — спокойные
          нейтрали, акценты — проверенные роли 9–11).
          «Чистые темы» не ставят ни одного класса.
        </p>
        <div class="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div
            v-for="paletteItem in showcasePalettes"
            :key="paletteItem.id"
            class="overflow-hidden rounded-xl border border-default"
            :data-palette="paletteItem.id"
          >
            <div
              class="p-3"
              :class="[paletteItem.washClass, paletteItem.washClass ? 'page-bg-tint' : '']"
              :style="paletteItem.washClass ? { '--page-bg-tint-mix': '16%' } : undefined"
            >
              <div class="surface-panel space-y-2 p-3" :class="paletteItem.fillClass">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-sm font-medium text-highlighted">{{ paletteItem.label }}</span>
                  <span class="flex items-center gap-1" aria-hidden="true">
                    <span
                      v-for="accent in paletteItem.accents"
                      :key="accent.id"
                      class="size-3 rounded-full"
                      :class="`accent-${accent.id}`"
                      :style="{ backgroundColor: 'var(--ui-primary)' }"
                      :title="accent.label"
                    />
                  </span>
                </div>
                <p class="text-sm text-muted">Текст на панели и приглушённая подпись</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!--
        Плотность заливки: одна настройка на любой цвет, своя для светлой и тёмной
        темы. 100% — сплошная панель (так продукт выглядит без настроек), ниже —
        полупрозрачная с размытием. Подложка образцов тонированная (`wash-mint` +
        `.page-bg-tint`) — иначе прозрачность на белом холсте не видна.
        Набор заливки — `fill-theme` (цвет из темы): пастель `fill-mist` в тёмной
        теме давала светлую панель с белым `text-highlighted` (1.06:1). Теперь
        текст на образце читается в обеих темах при всех трёх плотностях
        (5.5–17.8:1), цвет у трёх образцов один и тот же — меняется только плотность.
      -->
      <div class="rounded-xl border border-default p-4">
        <p class="text-sm font-medium text-highlighted">Плотность заливки: 100% / 72% / 18%</p>
        <p class="mt-1 max-w-2xl text-xs text-muted">
          Токены <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--surface-fill</code>
          (цвет набора <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">fill-*</code>) и
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--surface-fill-alpha</code>
          (плотность). При 100% панель сплошная и без размытия; ниже — полупрозрачная
          с размытием, которое включает класс
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">surface-glass</code>
          на корне (CSS не умеет сравнивать проценты). Строка внутри всегда легче панели:
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--surface-row-alpha</code>
          — 0.72 от плотности. В профилях вида при стекле плотность держится в диапазоне
          55–95% (ползунок «Прозрачность стекла» — 5–45%, по умолчанию 72% / 28%).
        </p>
        <div class="mt-3 grid gap-3 sm:grid-cols-3">
          <div
            v-for="density in fillDensities"
            :key="density.value"
            class="fill-theme page-bg-tint rounded-xl p-3"
            :class="[isDark ? 'wash-pine' : 'wash-mint', density.glass ? 'surface-glass' : '']"
            :style="{
              '--surface-fill-alpha': `${density.value}%`,
              '--surface-row-alpha': `${Math.round(density.value * 0.72)}%`,
            }"
            :data-fill-density="density.value"
          >
            <div class="surface-panel p-3">
              <p class="text-sm font-medium text-highlighted">{{ density.label }}</p>
              <div class="surface-row mt-2 px-2 py-1 text-xs text-muted">строка внутри панели</div>
              <p class="mt-2 text-xs text-muted">{{ density.note }}</p>
            </div>
          </div>
        </div>
      </div>

      <!--
        Узор фона: только градиенты и SVG-маска, без картинок. Дефолт продукта —
        прозрачность 0 (слоя нет вообще); на витрине прозрачность задана локально,
        иначе образец был бы пустым. Цвет узора — пара `--wash-a`/`--wash-b`.
      -->
      <div class="rounded-xl border border-default p-4">
        <p class="text-sm font-medium text-highlighted">Узор фона</p>
        <p class="mt-1 max-w-2xl text-xs text-muted">
          Классы
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">pattern-dots / grid / diagonal / rings / grain</code>
          и токен <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--pattern-opacity</code>
          (по умолчанию 0 — узора нет). Цвет узора берётся из пары
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--wash-a</code> /
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--wash-b</code>
          (классы <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">wash-*</code>),
          холст — <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">page-bg-tint</code>.
          Слой не перехватывает клики и не создаёт горизонтального скролла.
        </p>
        <div class="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div v-for="pattern in showcasePatterns" :key="pattern.id">
            <div
              class="page-bg-tint relative h-16 overflow-hidden rounded-lg border border-default"
              :class="isDark ? 'wash-berry' : 'wash-lavender'"
            >
              <span
                class="pattern absolute inset-0"
                :class="`pattern-${pattern.id}`"
                :style="{ '--pattern-opacity': showcasePatternOpacity }"
                :data-pattern="pattern.id"
                aria-hidden="true"
              />
            </div>
            <p class="mt-1 text-xs text-muted">{{ pattern.label }}</p>
          </div>
        </div>
      </div>

      <!--
        Акценты: у каждого три переменные (`--ui-primary`, `--accent-ink`,
        `--accent-solid`). Ниже ровно те две пары, по которым проверяется AA:
        мелкий текст на подложке `bg-primary/10` и текст на залитой кнопке.
      -->
      <div class="rounded-xl border border-default p-4">
        <p class="text-sm font-medium text-highlighted">Акценты: 5 наборов, оба текста — AA</p>
        <p class="mt-1 max-w-2xl text-xs text-muted">
          Класс <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">accent-*</code>
          на корне меняет <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--ui-primary</code>
          (кружки, иконки, полосы),
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--accent-ink</code>
          (мелкий текст на подложке) и
          <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--accent-solid</code>
          (заливка залитой кнопки с инвертированным текстом). Контраст всех пяти в обеих
          темах держит <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">design-check --accent &lt;id&gt;</code>.
        </p>
        <div class="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div
            v-for="accent in showcaseAccents"
            :key="accent.id"
            class="space-y-2 rounded-lg border border-default p-3"
            :class="`accent-${accent.id}`"
            :data-accent="accent.id"
          >
            <div class="flex items-center gap-2">
              <span
                class="size-5 shrink-0 rounded-full"
                :style="{ backgroundColor: 'var(--ui-primary)' }"
                aria-hidden="true"
              />
              <span class="truncate text-xs font-medium text-highlighted">{{ accent.label }}</span>
            </div>
            <p class="accent-ink w-fit rounded bg-primary/10 px-1.5 py-0.5 text-xs">{{ accent.id }}</p>
            <UButton block class="accent-solid">{{ accent.label }}</UButton>
          </div>
        </div>
      </div>

      <!--
        Шрифты: класс `font-*` меняет `--font-sans`, поэтому образцу нужен ещё и
        `font-family: var(--font-sans)` — иначе он унаследовал бы шрифт страницы.
      -->
      <div class="rounded-xl border border-default p-4">
        <p class="text-sm font-medium text-highlighted">Шрифты: 4 кандидата</p>
        <p class="mt-1 max-w-2xl text-xs text-muted">
          Класс <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">font-*</code>
          на корне меняет <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--font-sans</code>.
          Все четыре раздаются локально (<code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">@nuxt/fonts</code>,
          subsets latin + cyrillic) — запросов в Google нет. Продуктовый шрифт — Rubik.
        </p>
        <div class="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div
            v-for="font in showcaseFonts"
            :key="font.id"
            class="rounded-lg border border-default p-3"
            :class="`font-${font.id}`"
            :style="{ fontFamily: 'var(--font-sans)' }"
            :data-font="font.id"
          >
            <p class="text-xs uppercase tracking-wider text-muted">{{ font.label }}</p>
            <p class="mt-1 text-lg font-medium text-highlighted">English Coach</p>
            <p class="text-sm text-muted">Личный репетитор</p>
            <p class="mt-1 text-xs text-muted">{{ font.note }}</p>
          </div>
        </div>
      </div>
    </section>

    <!-- Компоненты-обёртки -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Карточки</h2>
      <p class="max-w-2xl text-sm text-muted">
        Карточка — тот же слой, что панель экрана: фон
        <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">--surface-panel-bg</code>,
        граница 1px, радиус 28px и внутренняя световая грань вместо внешней тени.
        Вид задан один раз в <code class="rounded bg-elevated px-1 py-0.5 font-mono text-xs">app.config.ts</code>:
        экран вид карточки не переопределяет.
      </p>
      <div class="grid gap-4 sm:grid-cols-2">
        <UCard>
          <template #header>
            <h3 class="font-medium text-highlighted">Обычная карточка</h3>
          </template>
          <p class="text-sm text-muted">
            Заголовок, тело и подвал собираются слотами — отступы внутри уже заданы токенами.
            Не добавляйте свои padding'и: если нужно иначе — меняйте токен.
          </p>
          <template #footer>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" size="sm">Отмена</UButton>
              <UButton size="sm">Сохранить</UButton>
            </div>
          </template>
        </UCard>

        <UCard variant="subtle">
          <h3 class="font-medium text-highlighted">Акцентная карточка</h3>
          <p class="mt-2 text-sm text-muted">
            variant="subtle" — для второстепенных блоков, чтобы не конкурировать
            с основным действием на экране. Мягкая подложка остаётся, радиус и
            граница — как у панели.
          </p>
        </UCard>
      </div>

      <!-- Строка внутри карточки: второй уровень, отступ от края карточки — не 0. -->
      <UCard>
        <h3 class="font-medium text-highlighted">Карточка со строкой внутри</h3>
        <p class="mt-1 text-sm text-muted">
          Вложенный уровень — только с зазором: «панель в панели» без отступа не читается.
        </p>
        <div class="surface-row mt-3 flex items-center justify-between gap-3 p-3">
          <span class="text-sm text-highlighted">Строка внутри карточки</span>
          <UBadge color="neutral" variant="subtle" size="sm">второй уровень</UBadge>
        </div>
      </UCard>
    </section>

    <!-- Чтение: пункт рейла, карточка книги, настройки, оглавление, текст главы -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Чтение</h2>
      <p class="max-w-2xl text-sm text-muted">
        Образцы раздела «Чтение»: пункт рейла, карточка книги в библиотеке,
        настройки типографики, оглавление и текст главы. Один и тот же вид
        используется на <code class="font-mono text-xs">/reading</code> и в читалке.
      </p>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-2 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Пункт рейла</p>
          <div class="max-w-56 space-y-1">
            <UButton
              to="/reading"
              icon="i-lucide-book-open"
              color="neutral"
              variant="soft"
              class="justify-start text-primary"
              block
            >
              Чтение
            </UButton>
            <UButton icon="i-lucide-book-open" color="neutral" variant="ghost" class="justify-start" block>
              Чтение (не активен)
            </UButton>
            <UButton
              to="/chat"
              icon="i-lucide-message-circle"
              color="neutral"
              variant="soft"
              class="justify-start text-primary"
              block
            >
              Занятия
            </UButton>
            <UButton icon="i-lucide-pen-line" disabled color="neutral" variant="ghost" class="justify-start" block>
              Упражнения
              <template #trailing>
                <UBadge class="ml-auto" color="neutral" variant="subtle" size="sm">скоро</UBadge>
              </template>
            </UButton>
          </div>
          <p class="text-xs text-muted">
            Активный пункт — `variant="soft"` и цвет `primary`; выключенный раздел — бейдж
            «скоро». «Занятия» — тоже активный раздел (чат с репетитором), поэтому ссылка
            ведёт на <code class="font-mono text-xs">/chat</code>.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Карточка книги</p>
          <ReadingBookCard :book="demoBookRead" primary />
          <ReadingBookCard :book="demoBookNew" />
          <p class="text-xs text-muted">
            Сверху — книга с прогрессом 42% и кнопкой «Продолжить» (единственная
            primary на экране), ниже — новая («Читать», нейтральная).
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Настройки чтения</p>
          <ReadingSettingsPanel
            :prefs="readerPrefs"
            @update="(patch) => (readerPrefs = { ...readerPrefs, ...patch })"
            @reset="readerPrefs = { ...READER_DEFAULT_PREFS }"
          />
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Оглавление и текст главы</p>
          <ReadingChapterList
            :chapters="demoChapters"
            :current="demoChapterIndex"
            @select="(index) => (demoChapterIndex = index)"
          />
          <div class="rounded-lg bg-elevated/40 p-4">
            <ReadingTextBody :html="demoChapterHtml" title="Chapter Two" :prefs="readerPrefs" />
          </div>
        </div>
      </div>

      <!-- Слово в контексте: поповер перевода и все его состояния.
           Только на клиенте: HTML статьи словаря санитизируется через DOMParser,
           которого нет на сервере, — иначе получили бы рассинхрон гидрации. -->
      <ClientOnly>
        <div class="mt-4 space-y-3 rounded-xl border border-default p-4">
          <div class="space-y-1">
            <p class="text-xs uppercase tracking-wider text-muted">Слово в контексте</p>
            <p class="max-w-2xl text-sm text-muted">
              Тап по слову в тексте или выделение фразы → поповер: статья локального словаря
              (headword, часть речи, русский перевод), кнопка «В словарь» и «Перевести
              предложение» — перевод показывается под оригиналом, кнопка «Скрыть» его прячет.
              На телефоне вместо поповера — выдвижная панель снизу.
            </p>
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <!-- Главный вид: слово найдено, ещё не в словаре -->
            <div class="rounded-lg bg-elevated/40 p-4">
              <p class="mb-2 text-xs uppercase tracking-wider text-muted">Слово найдено</p>
              <ReadingWordPopover
                word="wielded"
                headword="wield"
                state="found"
                :html="demoDictHtml"
              />
            </div>

            <!-- Уже сохранено: компактный перевод и статус -->
            <div class="rounded-lg bg-elevated/40 p-4">
              <p class="mb-2 text-xs uppercase tracking-wider text-muted">Уже в словаре</p>
              <ReadingWordPopover
                word="wielded"
                headword="wield"
                state="found"
                :html="demoDictHtml"
                :saved="demoLexeme"
              />
            </div>

            <!-- Перевод предложения: оригинал + перевод под ним -->
            <div class="rounded-lg bg-elevated/40 p-4">
              <p class="mb-2 text-xs uppercase tracking-wider text-muted">Перевод предложения</p>
              <ReadingWordPopover
                word="wielded"
                headword="wield"
                state="found"
                :html="demoDictHtml"
                sentence="He wielded the axe with skill."
                :translation="demoSentenceTranslation"
                translation-visible
              />
            </div>

            <!-- Перевод предложения в работе: скелетон вместо текста -->
            <div class="rounded-lg bg-elevated/40 p-4">
              <p class="mb-2 text-xs uppercase tracking-wider text-muted">Перевод идёт</p>
              <ReadingWordPopover
                word="wielded"
                headword="wield"
                state="found"
                :html="demoDictHtml"
                sentence="He wielded the axe with skill."
                translation-loading
              />
            </div>

            <!-- Ошибка шлюза: понятный текст и «Повторить», без кодов -->
            <div class="rounded-lg bg-elevated/40 p-4">
              <p class="mb-2 text-xs uppercase tracking-wider text-muted">Перевод не удался</p>
              <ReadingWordPopover
                word="wielded"
                headword="wield"
                state="found"
                :html="demoDictHtml"
                sentence="He wielded the axe with skill."
                translation-error="Модель сейчас не отвечает. Попробуйте ещё раз через минуту."
              />
            </div>

            <!-- Длинный сохранённый перевод: три строки + «Показать полностью» -->
            <div class="rounded-lg bg-elevated/40 p-4">
              <p class="mb-2 text-xs uppercase tracking-wider text-muted">
                Перевод длинный
              </p>
              <ReadingWordPopover
                word="right"
                state="found"
                html="<div><i>n.</i> <b>пра́во</b></div>"
                :saved="demoLongLexeme"
              />
            </div>

            <!-- Фраза на телефоне (панель снизу) -->
            <div class="rounded-lg bg-elevated/40 p-4">
              <p class="mb-2 text-xs uppercase tracking-wider text-muted">Фраза (не найдена)</p>
              <ReadingWordPopover
                word="old man trusted"
                phrase
                state="notfound"
              />
            </div>
          </div>

          <div class="grid gap-4 lg:grid-cols-3">
            <div
              v-for="variant in demoWordStates"
              :key="variant.label"
              class="rounded-lg border border-default p-4"
            >
              <p class="mb-1 text-xs uppercase tracking-wider text-muted">{{ variant.label }}</p>
              <ReadingWordPopover
                :word="variant.state === 'found' ? 'goose' : 'zzzzqqq'"
                :headword="variant.state === 'found' ? 'goose' : ''"
                :state="variant.state"
                :html="variant.state === 'found' ? '<div><i>n.</i> <b>гусь</b></div>' : null"
              />
              <p class="mt-2 text-xs text-muted">{{ variant.note }}</p>
            </div>
          </div>

          <p class="text-xs text-muted">
            Источник словаря подписан всегда — {{ DICT_ATTRIBUTION }}. В браузер не уходит ни
            одного словарного запроса: словарь лежит статикой и кэшируется сервис-воркером.
          </p>
        </div>
          <template #fallback>
            <div class="mt-4 grid gap-4 rounded-xl border border-default p-4 lg:grid-cols-3">
              <USkeleton v-for="i in 3" :key="i" class="h-40 rounded-lg" />
            </div>
          </template>
      </ClientOnly>
    </section>

    <!-- Карточки повторения: лицо/оборот, кнопки оценок, варианты ответа -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Карточки повторения</h2>
      <p class="max-w-2xl text-sm text-muted">
        Образцы раздела «Карточки»: одна карточка в двух состояниях (лицо и оборот),
        четыре кнопки оценки с интервалами FSRS, четыре варианта ответа — до и после
        выбора, режим «Своими словами» с разбором модели и сегмент из четырёх режимов
        (четвёртый — «Упражнения», дневной набор заданий на примитивах).
        Интервалы считает сервер, кнопки и варианты подписаны клавишами
        <code class="font-mono text-xs">1–4</code>; «Показать ответ» и «Далее» — <code class="font-mono text-xs">Space</code>.
      </p>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Лицо карточки</p>
          <CardsReviewCard
            :front="demoQueueCard.lexeme.text"
            :back="demoQueueCard.lexeme.translation"
            :context="demoQueueCard.lexeme.context"
            :direction="demoQueueCard.direction"
          />
          <p class="text-xs text-muted">
            До ответа видно только слово — иначе повторение превращается в узнавание
            знакомой пары.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Оборот и оценка</p>
          <CardsReviewCard
            :front="demoQueueCard.lexeme.text"
            :back="demoQueueCard.lexeme.translation"
            :context="demoQueueCard.lexeme.context"
            :direction="demoQueueCard.direction"
            revealed
          />
          <CardsRatingButtons :options="demoOptions" />
          <p class="text-xs text-muted">
            Под каждой кнопкой — интервал из планировщика: «через 10 мин», «через 3 дня».
            Нажимать не нужно: витрина вид не меняет.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Варианты ответа</p>
          <p class="text-center text-2xl font-semibold tracking-tight text-highlighted">
            {{ demoQueueCard.lexeme.text }}
          </p>
          <CardsChoiceOptions
            :choices="demoQueueCard.choices ?? []"
            :chosen="demoChoiceChosen"
            :correct="demoQueueCard.lexeme.translation"
            @select="(choice) => (demoChoiceChosen = choice)"
          />
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs text-muted">
              Верный вариант — <code class="font-mono text-xs">success</code>, выбранный
              неверный — <code class="font-mono text-xs">error</code>.
            </p>
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              :disabled="demoChoiceChosen === null"
              @click="demoChoiceChosen = null"
            >
              Сбросить выбор
            </UButton>
          </div>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Своими словами (продукция)</p>
          <CardsProductionAnswer
            v-model="demoProductionAnswer"
            :grade="demoProductionGrade"
            :topic-labels="demoTopicLabels"
          />
          <CardsRatingButtons :options="demoOptions" suggested="good" />
          <p class="text-xs text-muted">
            Предложение модели предвыбрано («Подтвердить: Good»), рядом — остальные три:
            итоговая оценка всегда за владельцем. Нажимать не нужно: на витрине запросов нет.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Режим повторения</p>
          <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Режим повторения (образец)">
            <UButton
              v-for="option in CARDS_MODE_OPTIONS"
              :key="option.value"
              color="neutral"
              :variant="demoCardsMode === option.value ? 'soft' : 'outline'"
              size="lg"
              :icon="option.icon"
              :aria-pressed="demoCardsMode === option.value"
              @click="demoCardsMode = option.value"
            >
              {{ option.label }}
            </UButton>
          </div>
          <USwitch
            :model-value="true"
            label="Свитч для пары «да/нет»"
            description="Режимы повторения взаимоисключающие — им нужен сегмент, а свитч остаётся для включения/выключения"
            size="lg"
          />
          <p class="text-xs text-muted">
            Четыре режима — один сегмент (`role="group"` + `aria-pressed`): свитчи могли бы
            оказаться включёнными одновременно. На узком экране кнопки переносятся на вторую строку.
          </p>
        </div>
      </div>

      <div class="grid gap-3 sm:grid-cols-3">
        <div class="rounded-xl border border-default bg-elevated/60 p-4 text-center">
          <p class="text-xs text-muted">К повторению</p>
          <p class="mt-1 text-2xl font-semibold text-highlighted">8</p>
        </div>
        <div class="rounded-xl border border-default bg-elevated/60 p-4 text-center">
          <p class="text-xs text-muted">Новых осталось</p>
          <p class="mt-1 text-2xl font-semibold text-highlighted">6</p>
        </div>
        <div class="rounded-xl border border-default bg-elevated/60 p-4 text-center">
          <p class="text-xs text-muted">Сделано сегодня</p>
          <p class="mt-1 text-2xl font-semibold text-highlighted">12</p>
        </div>
      </div>
      <div class="space-y-1">
        <div class="flex items-center justify-between text-xs text-muted">
          <span>Прогресс дня</span>
          <span>46%</span>
        </div>
        <UProgress :model-value="46" size="sm" aria-label="Прогресс дня (образец)" />
      </div>
    </section>


    <!-- Словарь: строка слова, бейджи статусов, форма добавления -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Словарь</h2>
      <p class="max-w-2xl text-sm text-muted">
        Образцы раздела «Словарь»: строка слова в списке и в раскрытом виде, бейджи
        статусов и форма добавления. Статус слова считает сервер из карточек
        (ни одной оценки — «Новое», интервал дошёл до 21 дня — «Освоено»), поэтому
        здесь он задан явно. Нажимать ничего не нужно: витрина показывает вид и не
        делает запросов.
      </p>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Бейджи статусов</p>
          <div class="flex flex-wrap items-center gap-2">
            <DictionaryStatusBadge
              v-for="status in demoStatuses"
              :key="status"
              :status="status"
            />
          </div>
          <p class="text-xs text-muted">
            Цвет — роль (`info`/`warning`/`success`), а не акцент экрана: единственный
            `primary` на странице остаётся у кнопки «Добавить слово».
          </p>
        </div>

        <div class="@container space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Счётчики словаря</p>
          <!--
            Колонки считаются по ширине блока, а не окна: витрина стоит в двухколоночной
            раскладке, и `sm:grid-cols-4` срабатывал по вьюпорту, когда самому блоку было
            350 px — карточки сжимались до 82 px, «В повторении» ломалось на две строки,
            а «Освоенные» (66 px текста) не влезали в 56 px. Порог `@md` (28rem) — тот, с
            которого в карточке 121 px и подпись влезает в одну строку; всё уже — две
            колонки, как на /dictionary на телефоне.
          -->
          <div class="grid grid-cols-2 gap-3 @md:grid-cols-4">
            <div
              v-for="counter in demoDictionaryCounts"
              :key="counter.label"
              class="rounded-xl border border-default bg-elevated/60 p-3"
            >
              <p class="text-xs text-muted">{{ counter.label }}</p>
              <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counter.value }}</p>
            </div>
          </div>
          <p class="text-xs text-muted">
            Карточки те же, что на /dictionary (78 px высотой, подпись в одну строку,
            число — под ней). Колонок меньше, чем на экране, потому что блок витрины
            уже: в две колонки карточка ~169 px, в четыре — 82 px и подписи ломаются.
          </p>
        </div>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">Строка слова (список)</p>
        <ul class="space-y-2">
          <DictionaryLexemeRow :lexeme="demoNewWord" />
          <DictionaryLexemeRow :lexeme="demoLearningWord" />
          <DictionaryLexemeRow :lexeme="demoMatureWord" />
        </ul>
        <p class="text-xs text-muted">
          Слово крупно, перевод — вторично, контекст — одной строкой с обрезкой,
          источник и дата повторения — подписью. Клик по строке раскрывает деталь.
        </p>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">
          Строка слова — деталь раскрыта
        </p>
        <ul class="space-y-2">
          <DictionaryLexemeRow :lexeme="demoLearningWord" open duplicate />
        </ul>
        <p class="text-xs text-muted">
          В детали: контекст целиком, источник со ссылкой «Открыть в книге», история
          последних оценок и действия. Подсветка «Это слово уже есть в словаре»
          появляется после повторного добавления — дубликат не создаётся.
        </p>
      </div>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Форма: новое слово</p>
          <DictionaryLexemeForm />
          <p class="text-xs text-muted">
            Та же форма живёт в `UDrawer` снизу на телефоне и в `UModal` на десктопе.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">
            Форма: правка (слово неизменяемо)
          </p>
          <DictionaryLexemeForm mode="edit" :lexeme="demoMatureWord" />
          <p class="text-xs text-muted">
            В правке слово показано текстом: `text` — identity записи, смена слова это
            «удалить и добавить». Меняются перевод и контекст.
          </p>
        </div>
      </div>
    </section>

    <!-- Занятия: сообщения, индикатор печати, композер, форма профиля -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Занятия с репетитором</h2>
      <p class="max-w-2xl text-sm text-muted">
        Образцы раздела «Занятия»: реплики (своя и ответ репетитора), оборванный ответ,
        индикатор «печатает», поле ввода в двух состояниях и форма профиля из панели
        «Настройки профиля». Ответ репетитора — markdown-минимум (**жирный**, *курсив*,
        `code`, списки) и <strong>без HTML</strong>: текст модели рисуется Vue-интерполяцией,
        поэтому разметка из ответа не выполняется. Нажимать ничего не нужно: стрима здесь
        нет, форма ничего не сохраняет.
      </p>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-4 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Лента сообщений</p>
          <ChatMessage role="user" :content="demoChatUserMessage" />
          <ChatMessage role="assistant" :content="demoChatAnswer" />
          <ChatMessage role="assistant" :content="demoChatInterrupted" interrupted />
          <ChatTypingIndicator />
          <p class="text-xs text-muted">
            Ученик — справа, репетитор — слева. Пометка «ответ оборвался» появляется, когда
            стрим прервался (сеть, «Стоп», ошибка модели): частичный текст нельзя выдавать
            за готовый. Индикатор «печатает» виден до первого токена.
          </p>
        </div>

        <div class="space-y-4 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Поле ввода</p>
          <ChatComposer v-model="demoChatDraft" />
          <p class="text-xs text-muted">
            Enter — отправить, Shift+Enter — новая строка. Поле растёт под текст до 8 строк.
          </p>

          <p class="text-xs uppercase tracking-wider text-muted">Поле ввода: идёт ответ</p>
          <ChatComposer v-model="demoChatDraft" streaming />
          <p class="text-xs text-muted">
            Во время стрима на месте «Отправить» появляется «Стоп» — отмена на том же месте,
            где было действие. Esc останавливает ответ с клавиатуры.
          </p>
        </div>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">Голосовой ввод</p>
        <div class="flex flex-wrap items-center gap-x-8 gap-y-4">
          <div class="space-y-1.5">
            <p class="text-sm text-muted">ожидание</p>
            <ChatVoiceButton state="idle" :seconds="0" />
          </div>
          <div class="space-y-1.5">
            <p class="text-sm text-muted">слушает</p>
            <ChatVoiceButton state="recording" :seconds="7" />
          </div>
          <div class="space-y-1.5">
            <p class="text-sm text-muted">распознаю</p>
            <ChatVoiceButton state="transcribing" :seconds="0" />
          </div>
          <div class="space-y-1.5">
            <p class="text-sm text-muted">ошибка</p>
            <div class="flex items-center gap-2">
              <ChatVoiceButton state="error" :seconds="0" />
              <span class="text-sm text-error">Ничего не расслышал</span>
              <UButton color="neutral" variant="outline" size="md" class="max-lg:min-h-9" icon="i-lucide-rotate-ccw">
                Повторить
              </UButton>
            </div>
          </div>
        </div>
        <p class="text-sm text-muted">
          Микрофон — кнопка 36×36 рядом с полем ввода. Пока идёт запись, видны пульсация и
          таймер «Слушаю 0:07»; стоп запускает «Распознаю…», а распознанный текст
          дописывается в поле и отправляется обычной кнопкой. Ошибки — русским текстом и с
          «Повторить», набранное не теряется.
        </p>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">Озвучка</p>
        <div class="flex flex-wrap items-end gap-x-8 gap-y-4">
          <div class="space-y-1.5">
            <p class="text-sm text-muted">выключена</p>
            <ChatSpeechToggle :enabled="false" />
          </div>
          <div class="space-y-1.5">
            <p class="text-sm text-muted">включена</p>
            <ChatSpeechToggle :enabled="true" />
          </div>
          <div class="space-y-1.5">
            <p class="text-sm text-muted">озвучить</p>
            <ChatSpeakButton state="idle" />
          </div>
          <div class="space-y-1.5">
            <p class="text-sm text-muted">загрузка</p>
            <ChatSpeakButton state="loading" />
          </div>
          <div class="space-y-1.5">
            <p class="text-sm text-muted">играет</p>
            <ChatSpeakButton state="playing" />
          </div>
          <div class="w-full max-w-xs space-y-1.5">
            <div class="flex items-baseline justify-between gap-2">
              <p class="text-sm text-muted">Скорость речи</p>
              <span class="text-sm tabular-nums text-muted">{{ formatTtsSpeed(demoTtsSpeed) }}</span>
            </div>
            <USlider
              v-model="demoTtsSpeed"
              :min="TTS_SPEED_MIN"
              :max="TTS_SPEED_MAX"
              :step="TTS_SPEED_STEP"
              aria-label="Скорость речи (витрина)"
            />
          </div>
        </div>

        <div class="max-w-md rounded-xl border border-default bg-elevated px-4 py-3">
          <p class="mb-1 text-sm text-muted">Репетитор</p>
          <ChatMessage role="assistant" :content="demoChatAnswer" speakable />
        </div>

        <p class="text-sm text-muted">
          Динамик в шапке занятия — переключатель «Озвучка» (36×36, `aria-pressed`, хранится в
          localStorage устройства): при включённом новый ответ репетитора читается сам. У
          каждого ответа есть кнопка «Озвучить» 36×36: повторный клик останавливает, пока
          грузится wav — спиннер. Скорость 0.7–1.3 (шаг 0.05) живёт в `/settings` → «Голос»
          и сохраняется на сервере; здесь — на моковых данных. Одновременно звучит не больше
          одной озвучки, ошибки приходят тихим русским тостом.
        </p>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">
          Форма профиля (панель «Настройки профиля»)
        </p>
        <ChatProfileForm :profile="demoProfile" demo />
        <p class="text-xs text-muted">
          Уровень — стартовая калибровка с подписью «дальше система уточнит сама»; цели —
          по одной в строке; ошибки — тема и пример, добавляются и удаляются; методика —
          свободный текст. Всё это уходит в системный промпт репетитора.
        </p>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">
          Лексика из занятия (предпросмотр перед словарём)
        </p>
        <ChatLexemeCandidates :candidates="demoExtractionCandidates" />
        <p class="text-xs text-muted">
          Диалог открывается кнопкой в шапке занятия: на телефоне список выезжает снизу,
          на компьютере — открывается по центру. Новые слова включены, «уже в словаре»
          выключено и помечено, «было удалено» вернётся вместе с карточками. Перевод и
          контекст правятся здесь же: контекст — настоящее предложение из диалога, а не
          пример из головы модели. На витрине сохранение не работает.
        </p>
      </div>
    </section>

    <!-- Прогресс и отработки: темы, спарклайн, пример из журнала, задание -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Прогресс и отработки</h2>
      <p class="max-w-2xl text-sm text-muted">
        Образцы раздела «Прогресс»: сводка навыков, строки тем в трёх статусах
        (проблема / улучшается / закрыто), спарклайн частоты, пример ошибки из журнала
        и экран задания отработки. Проблемная тема выделена акцентом и словом
        «проблема», закрытая — галочкой: интерфейс не кричит о слабых местах (D29).
        На витрине ничего не отправляется — поле ответа живёт локально.
      </p>

      <div class="rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">Сводка: навыки, строка недели, счётчики</p>
        <div class="mt-3">
          <ProgressSummaryPanel :overview="demoProgressOverview" />
        </div>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">Тема: проблема (в фокусе)</p>
        <ProgressTopicRow :topic="demoProgressProblem" focused :expanded="false" />

        <p class="text-xs uppercase tracking-wider text-muted">Тема: улучшается</p>
        <ProgressTopicRow :topic="demoProgressImproving" :expanded="false" />

        <p class="text-xs uppercase tracking-wider text-muted">Тема: закрыто</p>
        <ProgressTopicRow :topic="demoProgressClosed" :expanded="false" />

        <p class="text-xs text-muted">
          Статус — слово и нейтральный бейдж. Клик по строке раскрывает примеры (на
          витрине не раскрывается), кнопка «Отработать» ведёт на экран задания.
        </p>
      </div>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Спарклайн: есть данные и пусто</p>
          <div class="w-40">
            <ProgressSparkline
              :values="demoProgressProblem.sparkline"
              label="Артикли: частота растёт"
              :height="32"
            />
          </div>
          <div class="w-40">
            <ProgressSparkline :values="[0, 0, 0, 0, 0, 0, 0, 0]" label="Новая тема: данных нет" :height="32" />
          </div>
          <p class="text-xs text-muted">
            Восемь недель частоты «на 100 слов». Без данных — ровная линия, а не пустое
            место: строка не «прыгает» при загрузке.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Пример из журнала ошибок</p>
          <ProgressErrorEventRow
            :excerpt="demoErrorEvent.excerpt"
            :correction="demoErrorEvent.correction"
            :source="demoErrorEvent.source"
            :created-at="demoErrorEvent.createdAt"
          />
          <p class="text-xs text-muted">
            «Было» зачёркнуто, «стало» — обычный текст; дата и источник подписаны словом
            («занятие», «повторение», «сочинение», «отработка»).
          </p>
        </div>
      </div>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Экран задания отработки</p>
          <ProgressDrillQuestion
            v-model="demoDrillDraft"
            excerpt="She is engineer at a big company."
            :index="2"
            :total="5"
          />
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Разбор задания: верно и с ошибкой</p>
          <ProgressDrillResultItem
            excerpt="She is engineer at a big company."
            expected="She is an engineer at a big company."
            your-answer="She is an engineer at a big company."
            :correct="true"
          />
          <ProgressDrillResultItem
            excerpt="I go to the school every morning."
            expected="I go to school every morning."
            your-answer="I go to a school every morning."
            :correct="false"
          />
          <p class="text-xs text-muted">
            Правильный вариант показывается только после проверки; ошибка — нейтральный
            бейдж «разбор» и свой ответ рядом с эталоном.
          </p>
        </div>
      </div>
    </section>

    <!-- Упражнения на чанках: карточка задания, четыре рендерера, разбор -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Упражнения</h2>
      <p class="max-w-2xl text-sm text-muted">
        Образцы режима «Упражнения» (четвёртый режим повторения в «Карточках»): карточка задания
        с меткой примитива и подсказкой-переводом,
        четыре рендерера — пропуск в предложении (<code class="font-mono text-xs">mask</code>),
        выбор варианта (<code class="font-mono text-xs">choice</code>), ввод
        (<code class="font-mono text-xs">typing</code>) и перестановка слов
        (<code class="font-mono text-xs">order</code>) — и разбор «Верно» / «Неверно» с эталоном.
        Правильного ответа в задании нет: эталон приходит только после ответа на весь набор.
        На витрине ничего не отправляется — выбор и поле живут локально.
      </p>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Задание с выбором варианта</p>
          <ExercisesExerciseCard renderer="choice" :prompt="demoExerciseChoice">
            <ExercisesChoiceAnswer
              v-model="demoExerciseChoiceValue"
              :options="demoExerciseChoice.options"
            />
          </ExercisesExerciseCard>
          <p class="text-sm text-muted">
            Выбранный вариант — акцентная рамка, галочка и
            <code class="font-mono text-xs">aria-pressed</code>; номера подписаны клавишами
            <code class="font-mono text-xs">1–4</code>.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Пропуск в предложении</p>
          <ExercisesExerciseCard renderer="mask" :prompt="demoExerciseMask">
            <ExercisesMaskAnswer v-model="demoExerciseMaskValue" :prompt="demoExerciseMask" />
          </ExercisesExerciseCard>
          <p class="text-sm text-muted">
            Предложение книги с пропуском: пустой слот с пунктирной линией, в него встаёт
            выбранное или набранное слово.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Поле ввода</p>
          <ExercisesExerciseCard renderer="typing" :prompt="demoExerciseTyping">
            <ExercisesTypingAnswer v-model="demoExerciseTypingValue" />
          </ExercisesExerciseCard>
          <p class="text-sm text-muted">
            Поле <code class="font-mono text-xs">size="lg"</code> с описанием: что считается
            ошибкой, а что нет. Проверяет сервер.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Перестановка слов</p>
          <ExercisesExerciseCard renderer="order" :prompt="{ hint: 'врач' }">
            <ExercisesOrderAnswer v-model="demoExerciseOrderValue" :words="demoExerciseOrderWords" />
          </ExercisesExerciseCard>
          <p class="text-sm text-muted">
            Слова вразброс — кнопки-пилюли; клик ставит слово в предложение, клик по
            поставленному возвращает его назад, <code class="font-mono text-xs">Backspace</code>
            убирает последнее. На 390 слова переносятся.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4 lg:col-span-2">
          <p class="text-xs uppercase tracking-wider text-muted">Разбор задания: верно и с ошибкой</p>
          <ExercisesExerciseResult correct expected="emits" your-answer="emits" />
          <ExercisesExerciseResult :correct="false" expected="emits" your-answer="emit" />
          <p class="text-sm text-muted">
            Эталон и вердикт показываются только после проверки; ошибка — не «двойка»: слово
            нейтральное, рядом правильный вариант и ответ владельца.
          </p>
        </div>
      </div>
    </section>

    <!-- Учебниковые упражнения: пропуск-инпут, банк слов и слоты, разбор (D32, этап 10.2) -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Учебниковые упражнения</h2>
      <p class="max-w-2xl text-sm text-muted">
        Экран прохождения упражнения из учебника (<code class="font-mono text-xs">/exercises/:id</code>):
        пункт — текст с пропусками в строку (<code class="font-mono text-xs">segments</code>), эталонов в нём
        нет — верность пропусков, итог и правильные ответы присылает сервер после проверки. Вид упражнения
        задаёт банк слов: без банка слова вписываются с клавиатуры, с банком — перетаскиваются на
        компьютере или ставятся тапом (слово → пропуск). На витрине ничего не отправляется.
      </p>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Строка с пропуском: ввод</p>
          <TextbookSentence
            v-model:answers="demoTextbookTypingAnswers"
            :segments="demoTextbookTypingSegments"
            :numbers="[1]"
            mode="typing"
          />
          <p class="text-sm text-muted">
            Поле стоит прямо в строке предложения: <code class="font-mono text-xs">text-base</code>
            (16px) — на телефоне нет зума при фокусе, ширина по числу символов, а подпись
            «Пропуск 1» читает скринридер.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">
            Банк слов: обычное, выбранное, использованное
          </p>
          <TextbookWordBank :words="demoTextbookBankWords" :selected="1" :used="[4]" />
          <p class="text-sm text-muted">
            Тап выбирает слово (плотная подложка акцента и
            <code class="font-mono text-xs">aria-pressed</code>), повторный тап снимает выбор.
            Расставленное слово расходуется и в банке недоступно — его возвращает нажатие по пропуску.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">
            Пропуск-слот: обычный, выбранный, заполненный
          </p>
          <div class="space-y-3">
            <div class="space-y-1">
              <p class="text-xs text-muted">Обычный</p>
              <TextbookSentence
                v-model:answers="demoTextbookSlotEmpty"
                :segments="demoTextbookSlotSegments"
                :numbers="[1]"
                mode="bank"
              />
            </div>
            <div class="space-y-1">
              <p class="text-xs text-muted">Выбранный — слово в банке выбрано, слот ждёт тапа</p>
              <TextbookSentence
                v-model:answers="demoTextbookSlotTarget"
                :segments="demoTextbookSlotSegments"
                :numbers="[1]"
                mode="bank"
                :selected-word="1"
              />
            </div>
            <div class="space-y-1">
              <p class="text-xs text-muted">Заполненный — слово из банка уже в пропуске</p>
              <TextbookSentence
                v-model:answers="demoTextbookSlotFilled"
                :segments="demoTextbookSlotSegments"
                :numbers="[1]"
                mode="bank"
              />
            </div>
          </div>
          <p class="text-sm text-muted">
            Слот — кнопка не меньше 36×36 (зона на телефоне), поэтому по пропуску можно попасть
            пальцем и с клавиатуры; заполненный слот возвращает слово в банк.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">
            Разбор пункта: верно и неверно, эталон рядом с ошибкой
          </p>
          <TextbookSentence
            :answers="demoTextbookReviewAnswers"
            :segments="demoTextbookReviewSegments"
            :numbers="[1, 2]"
            mode="typing"
            :results="demoTextbookReviewResults"
          />
          <TextbookSummary :correct="1" :total="2" :percent="50" />
          <p class="text-sm text-muted">
            Верный пропуск — зелёный с галочкой, неверный — красный, а рядом эталон. Итог — числа
            сервера («Верно N из M · P%»): клиент их не досчитывает, а ошибка не «двойка».
          </p>
        </div>
      </div>
    </section>

    <!-- «План»: недельный график с двумя показателями (этап 8.1) -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">План</h2>
      <p class="max-w-2xl text-sm text-muted">
        Недельный график раздела «План»: у каждого дня <b>два показателя</b> — интенсивность
        (баллы усилия, акцент) и время (минуты, нейтральный <code class="font-mono text-xs">bg-accented</code>).
        У каждой метрики своя шкала: общего курса «балл ↔ минута» нет, поэтому точные числа
        всегда подписаны словами — в сводке сверху и в
        <code class="font-mono text-xs">aria-label</code> графика
        (<code class="font-mono text-xs">role="img"</code>). Сегодня — последний столбик
        ряда: полная роль акцента и выделенная подпись дня. Нулевой день — видимая точка
        6 %, а не пустое место.
      </p>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Неделя с активностью</p>
          <PlanWeekIntensity :days="demoPlanDays" />
          <p class="text-sm text-muted">
            Столбики — доли от максимума своей метрики за неделю. Высота подписана
            дважды: числом в сводке и в <code class="font-mono text-xs">aria-label</code>.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Неделя без активности и загрузка</p>
          <PlanWeekIntensity :days="demoPlanEmptyDays" />
          <PlanWeekIntensity :days="[]" loading />
          <p class="text-sm text-muted">
            Пустая неделя — честные нули и подсказка словами, а не пустой экран. Скелетон
            той же формы, что и график: при загрузке экран не «прыгает».
          </p>
        </div>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">Цель: задана и не задана</p>
        <div class="grid gap-4 lg:grid-cols-2">
          <PlanGoalForm :goal="demoPlanGoal" :today-intensity="26" demo />
          <PlanGoalForm :goal="demoPlanNoGoal" demo />
        </div>
        <p class="text-sm text-muted">
          Ручного ввода баллов и процентов больше нет (D35): цель показывает прогресс дня в
          процентах от цели (<code class="font-mono text-xs">UProgress</code>) и доли разделов
          словами. Задать цель можно только предложением репетитора: черновик даёт кнопку
          «Сохранить цель», а шаг ±20 % («Полегче»/«Амбициознее») — вместо ручного ввода.
        </p>
      </div>

      <!-- «План», шаг 8.2: анкета «зачем вы учите язык» и карточка предложения -->
      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Анкета «зачем вы учите язык»: пустая</p>
          <PlanSurvey :plan="demoPlanEmpty" demo />
          <p class="text-sm text-muted">
            Пока режим не выбран, кнопка «Предложить план» выключена (сервер без ответа
            вернёт <code class="font-mono text-xs">400</code>), а «Зачем вы учите язык» — единственная
            обязательная развилка. Панель «Приоритеты» — шесть навыков по шкале 0..10:
            степперы <code class="font-mono text-xs">size="lg" square</code> (зона 36×36) с
            <code class="font-mono text-xs">aria-label</code>.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Анкета заполненная и предложение репетитора</p>
          <PlanSurvey :plan="demoPlanFilled" demo />
          <p class="text-sm text-muted">
            «Поднять уровень» открывает список ступеней CEFR (A1…C2). Приоритеты (0..10) уходят в
            промпт репетитора-планировщика и в строку о цели в занятии; доли разделов сервер
            считает из них сам. Карточка предложения показывает нагрузку, доли и «почему так»;
            само предложение цель не меняет — оно уезжает в черновик блока «Цель».
          </p>
        </div>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">Карточка предложения (без анкеты)</p>
        <PlanProposalCard :proposal="demoPlanProposal" demo />
        <p class="text-sm text-muted">
          Отдельный переиспользуемый блок: так его можно показывать где угодно, где есть
          <code class="font-mono text-xs">proposed</code>. Дата — когда собрано, не момент
          времени: сравнивать её с сегодняшним днём не нужно.
        </p>
      </div>
    </section>

    <!-- Конструктор сценария: этапы, чипы чанков, семантическая проверка (D32, 10.3) -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Конструктор сценария</h2>
      <p class="max-w-2xl text-sm text-muted">
        Сценарий из конструктора (<code class="font-mono text-xs">/exercises/constructor</code>,
        <code class="font-mono text-xs">/exercises/scenario/:id</code>): три этапа на одних и тех же
        предложениях. Карточки этапов — порядок и инструкции; чипы чанков — отметка «незнакомый»
        (по умолчанию отмечены все); разбор — результат сервера, где несовпавший чанк оценивает
        модель по смыслу, а при её недоступности ответ честно засчитывается неверным.
      </p>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Карточка этапов</p>
          <ol class="space-y-2">
            <li
              v-for="(stage, index) in demoScenarioStages"
              :key="stage.type"
              class="surface-row space-y-1 p-3"
            >
              <p class="flex flex-wrap items-center gap-2 text-base font-medium text-highlighted">
                <span class="text-muted">{{ index + 1 }}.</span>
                {{ SCENARIO_STAGE_LABELS[stage.type] }}
              </p>
              <p class="text-sm text-muted">
                {{ stage.instruction || SCENARIO_STAGE_HINTS[stage.type] }}
              </p>
              <ul
                v-if="stage.bank?.length"
                class="flex flex-wrap gap-2 pt-1"
                aria-label="Банк слов"
              >
                <li
                  v-for="(word, wordIndex) in stage.bank"
                  :key="`demo-stage-word-${wordIndex}`"
                  class="surface-row px-2.5 py-1 text-sm break-words text-highlighted"
                >
                  {{ word }}
                </li>
              </ul>
            </li>
          </ol>
          <p class="text-sm text-muted">
            Этапы хранятся в <code class="font-mono text-xs">stages</code> вместе с общим массивом
            <code class="font-mono text-xs">items</code> — предложения одни для всех трёх шагов.
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">
            Чанки: отмеченный незнакомый и неотмеченный
          </p>
          <div class="surface-row p-3">
            <ScenarioChunkText
              :item="demoScenarioPickItem"
              :selected="demoScenarioSelected"
              @toggle="demoToggleChunk"
            />
          </div>
          <p class="text-sm text-muted">
            Чанк — кнопка с <code class="font-mono text-xs">aria-pressed</code> и зоной ≥ 36×36:
            отмеченный залит плотной подложкой акцента (<code class="font-mono text-xs">bg-primary-soft</code>),
            неотмеченный — нейтральной пунктирной границей. Тап и Enter переключают отметку.
          </p>
        </div>
      </div>

      <div class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-xs uppercase tracking-wider text-muted">
          Семантическая проверка: верно по смыслу и недоступность модели
        </p>
        <ul class="space-y-1">
          <li class="text-sm break-words text-muted">
            <span class="font-medium text-success">Верно</span>
            · «look forward to» — ваш ответ «wait for with pleasure» · оценка смысла ·
            Смысл передан верно: это то же самое выражение.
          </li>
          <li class="text-sm break-words text-muted">
            <span class="font-medium text-error">Неверно</span>
            · «the weekend» — ваш ответ «weekday» · оценка смысла · Речь о буднях, а не о выходных.
          </li>
        </ul>
        <UAlert
          color="warning"
          variant="outline"
          icon="i-lucide-triangle-alert"
          title="Семантическая проверка недоступна"
          description="Модель не ответила на проверку несовпавших чанков — они засчитаны как неверные. Точная проверка при этом работала."
          role="status"
        />
        <p class="text-sm text-muted">
          Точное совпадение проверяется без модели (нормализация как у учебниковых упражнений);
          модель зовётся только для несовпавших ответов. Её отказ — не <code class="font-mono text-xs">500</code>:
          <code class="font-mono text-xs">method: "unavailable"</code> и понятное пояснение.
        </p>
      </div>
    </section>

    <section class="space-y-2 rounded-xl border border-default p-5">
      <h2 class="text-lg font-medium text-highlighted">Правила, которые витрина закрепляет</h2>
      <ul class="list-inside list-disc space-y-1 text-sm text-muted">
        <li>Никаких hex-цветов и произвольных отступов в .vue — только токены и классы системы.</li>
        <li>Один экран = один главный акцент (primary). Остальное — neutral.</li>
        <li>Любое действие имеет 4 состояния: обычное, hover, фокус, недоступное.</li>
        <li>Для загрузки — скелетон; для пустоты — текст-приглашение с действием; для ошибки — UAlert.</li>
        <li>Кликабельная зона на телефоне — не меньше 36×36 px.</li>
      </ul>
    </section>
  </div>
</template>
