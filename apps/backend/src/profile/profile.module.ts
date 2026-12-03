import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LearnerProfileEntity } from './entities/learner-profile.entity';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';

/**
 * Профиль ученика (D21): одна строка `learner_profile`, ручная правка уровня,
 * целей, частых ошибок и методики.
 *
 * `ProfileService` экспортируется: `ChatModule` собирает из профиля системный
 * промпт репетитора и не должен ходить в репозиторий напрямую (одно место, где
 * читается профиль и где он пишется).
 */
@Module({
  imports: [TypeOrmModule.forFeature([LearnerProfileEntity])],
  controllers: [ProfileController],
  providers: [ProfileService],
  exports: [ProfileService],
})
export class ProfileModule {}
