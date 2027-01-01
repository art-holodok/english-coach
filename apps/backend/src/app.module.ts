import { Module, OnModuleInit } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { BrandingModule } from './branding/branding.module';
import { FilesModule } from './files/files.module';
import { VersionModule } from './version/version.module';
import { HealthModule } from './health/health.module';
import { AppOpensModule } from './app-opens/app-opens.module';
import { BooksModule } from './books/books.module';
import { LexemesModule } from './lexemes/lexemes.module';
import { CardsModule } from './cards/cards.module';
import { SettingsModule } from './settings/settings.module';
import { LlmModule } from './llm/llm.module';
import { ProfileModule } from './profile/profile.module';
import { ChatModule } from './chat/chat.module';
import { ErrorsModule } from './errors/errors.module';
import { EssaysModule } from './essays/essays.module';
import { ExercisesModule } from './exercises/exercises.module';
import { TextbookModule } from './textbook/textbook.module';
import { ScenarioExercisesModule } from './scenario-exercises/scenario.module';
import { ThemeProfilesModule } from './theme-profiles/theme-profiles.module';
import { TranslationModule } from './translation/translation.module';
import { PlannerModule } from './planner/planner.module';
import { SpeechModule } from './speech/speech.module';
import { UsersService } from './users/users.service';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    UsersModule,
    BrandingModule,
    FilesModule,
    VersionModule,
    HealthModule,
    AppOpensModule,
    BooksModule,
    LexemesModule,
    SettingsModule,
    CardsModule,
    LlmModule,
    ProfileModule,
    ChatModule,
    ErrorsModule,
    // Сочинения (этап 6): тема, черновик, разбор через `distill_jobs`, лексика
    // из текста. Импортирует `ErrorsModule`, обратной зависимости нет.
    EssaysModule,
    // Упражнения на чанках (D22, этап 7): рецепты-данные, дневной набор на
    // текущей лексике и проверка попытки. Самодостаточный модуль, другие
    // модули его не импортируют (в отличие от `ErrorsModule`/`EssaysModule`).
    ExercisesModule,
    // Учебниковые упражнения (Мёрфи, D32, этап 10.2): библиотека, разбор текста
    // моделью (`textbook_parse`), CRUD и попытки. Самодостаточный модуль,
    // другие модули его не импортируют (вклад в «План» — SQL-агрегатом).
    TextbookModule,
    // Конструктор сценария (D32, этап 10.3): сборка моделью, CRUD, попытка с
    // точной + семантической проверкой чанков; экспортирует темы для промпта.
    ScenarioExercisesModule,
    ThemeProfilesModule,
    TranslationModule,
    // «План» (этап 8.1): интенсивность и время по модулям, цель и streak.
    // Читает таблицы модулей агрегатами и секцию `settings.planner`; сам
    // другие модули не импортируют.
    PlannerModule,
    // Голосовой ввод (D24, этап 12.1): распознавание речи Groq STT.
    SpeechModule,
  ],
})
export class AppModule implements OnModuleInit {
  constructor(
    private readonly usersService: UsersService,
  ) {}

  async onModuleInit() {
    // Seed default admin on startup if no users exist
    await this.seedAdmin();
    console.log('Database seeded if needed.');
  }

  private async seedAdmin() {
    const count = await this.usersService.count();
    if (count.total > 0) return;

    const login = process.env.ADMIN_LOGIN || 'admin';
    const password = process.env.ADMIN_PASSWORD || 'admin';

    try {
      await this.usersService.create({ login, password, role: 'admin' });
      console.log(`Admin "${login}" created (password: ${password})`);
    } catch (e: any) {
      // User already exists (race condition during seed)
      console.log(`Admin "${login}" already exists.`);
    }
  }
}
