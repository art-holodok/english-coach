import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppOpenEntity } from './entities/app-open.entity';
import { AppOpensController } from './app-opens.controller';
import { AppOpensService } from './app-opens.service';

@Module({
  imports: [TypeOrmModule.forFeature([AppOpenEntity])],
  controllers: [AppOpensController],
  providers: [AppOpensService],
  exports: [AppOpensService],
})
export class AppOpensModule {}
