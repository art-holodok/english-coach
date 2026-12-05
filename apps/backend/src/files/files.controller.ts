import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Logger,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response, Request as ExpressRequest } from 'express';
import { FileService } from './file.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PresignedUploadRequestDto } from './dto/presigned-upload-request.dto';
import { PresignedDownloadQueryDto } from './dto/presigned-download-query.dto';
import { UpdateFileMetaRequestDto } from './dto/update-file-meta-request.dto';
import { ListFilesQueryDto } from './dto/list-files-query.dto';
import { buildContentDisposition } from './file.utils';

/**
 * Лимит фото фона профиля темы — 2 МБ (критерий 12 задачи
 * `03_theme_profiles_server`). Значение совпадает с клиентским
 * `PHOTO_MAX_BYTES` (`apps/frontend/app/utils/theme-tune.ts`): панель проверяет
 * размер до отправки, сервер — независимо, потому что клиенту верить нельзя.
 */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Типы картинок, которые принимаются как фото фона (клиентский `PHOTO_TYPES`). */
export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/**
 * Страховка от гигантских тел запроса — это **не** бизнес-лимит, а обрыв
 * чтения на уровне multer (иначе буфер любого размера осядет в памяти).
 *
 * Этим же эндпоинтом грузят не только картинки (админка `/admin/files`), и
 * раньше размер не ограничивался вовсе, поэтому общий потолок намеренно
 * большой: правило 2 МБ действует только на изображения (см. `assertImageAllowed`).
 */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/**
 * Контроллер файлов. Префикс `files` → итоговый путь `/api/files/...`.
 *
 * Все эндпоинты под JWT. fileKey передаётся в query (?fileKey=...) для
 * надёжной поддержки ключей со слэшами (напр. `uploads/abc_.png`).
 *
 * Эндпоинты:
 *   POST   /api/files                   multipart `file` → прямая загрузка
 *   POST   /api/files/presigned-upload  JSON   → presigned PUT url (только при заданном S3, иначе 501)
 *   POST   /api/files/update-meta       JSON   → подтянуть size/contentType/inStorage
 *   GET    /api/files/presigned-url?fileKey=&disposition=&expiresIn=&filename= (только при S3)
 *   GET    /api/files/stream?fileKey=...       → стрим (inline)
 *   GET    /api/files/download?fileKey=...     → стрим (attachment)
 *   DELETE /api/files?fileKey=...
 *
 * Хранилище: S3, а если `S3_ENDPOINT`/`S3_BUCKET`/`S3_ACCESS_KEY`/`S3_SECRET_KEY`
 * не заданы (dev/e2e) — локальный каталог `apps/backend/data/uploads`.
 * Контракт ручек в обоих режимах одинаковый, кроме presigned (там — `501`).
 */
@Controller('files')
export class FilesController {
  private readonly logger = new Logger(FilesController.name);

  constructor(private readonly fileService: FileService) {}

  /**
   * Прямая загрузка через multipart.
   *
   * Лимиты в двух местах: у multer — общий потолок тела (`MAX_UPLOAD_BYTES`,
   * обрывает чтение), в обработчике — правило для изображений (только
   * png/jpeg/webp и не больше 2 МБ). Не-картинки (админка `/admin/files`) идут
   * как раньше.
   */
  @Post()
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  async uploadFile(@UploadedFile() file: Express.Multer.File, @Req() req: ExpressRequest) {
    if (!file) {
      throw new NotFoundException('No file uploaded (field "file" expected)');
    }
    this.assertImageAllowed(file);
    return this.fileService.uploadFileWithRandomName(file.buffer, {
      contentType: file.mimetype,
      originalFileName: file.originalname,
      userId: req.user?.['id'],
    });
  }

  /** Список файлов с фильтром по fileKey и пагинацией. */
  @Get()
  @UseGuards(JwtAuthGuard)
  async listFiles(@Query() query: ListFilesQueryDto) {
    return this.fileService.listFiles({
      search: query.search,
      limit: query.limit,
      offset: query.offset,
    });
  }

  /** Запрос presigned PUT-URL — клиент льёт файл напрямую в S3. */
  @Post('presigned-upload')
  @UseGuards(JwtAuthGuard)
  async presignedUpload(@Req() req: ExpressRequest, @Body() body: PresignedUploadRequestDto) {
    return this.fileService.getPresignedUploadUrl(
      { id: req.user?.['id'] },
      body,
    );
  }

  /** Обновить мета после presigned-загрузки (size/contentType/inStorage=true). */
  @Post('update-meta')
  @UseGuards(JwtAuthGuard)
  async updateMeta(@Body() body: UpdateFileMetaRequestDto) {
    await this.fileService.updateFileMeta(body.fileKey);
    return { ok: true };
  }

  /** Presigned GET-URL для скачивания. */
  @Get('presigned-url')
  @UseGuards(JwtAuthGuard)
  async presignedDownloadUrl(@Query() query: PresignedDownloadQueryDto) {
    if (!query.fileKey) throw new NotFoundException('fileKey is required');
    return this.fileService.getSignedDownloadUrl(query.fileKey, {
      disposition: query.disposition,
      filename: query.filename,
      expiresIn: query.expiresIn,
    });
  }

  /** Стрим файла (inline — браузер показывает). */
  @Get('stream')
  @UseGuards(JwtAuthGuard)
  async streamFile(@Query('fileKey') fileKey: string, @Res() res: Response) {
    if (!fileKey) throw new NotFoundException('fileKey is required');
    await this.pipeFile(fileKey, res, 'inline');
  }

  /** Скачивание файла (attachment — браузер сохраняет). */
  @Get('download')
  @UseGuards(JwtAuthGuard)
  async downloadFile(@Query('fileKey') fileKey: string, @Res() res: Response) {
    if (!fileKey) throw new NotFoundException('fileKey is required');
    await this.pipeFile(fileKey, res, 'attachment');
  }

  /** Удаление файла (объект в S3 или файл на диске + запись в БД). */
  @Delete()
  @UseGuards(JwtAuthGuard)
  async deleteFile(@Query('fileKey') fileKey: string) {
    if (!fileKey) throw new NotFoundException('fileKey is required');
    return this.fileService.deleteFile(fileKey);
  }

  // ───────────────────────── helpers ─────────────────────────

  /**
   * Проверки для изображений: фото фона профиля темы.
   *
   * Почему по типу, а не для всех файлов: эндпоинт общий — через него грузит
   * админка (`/admin/files`), там лимит 2 МБ был бы регрессией. Поэтому:
   *   - не-картинка (`application/epub+zip`, `application/pdf`, …) — как раньше;
   *   - картинка не из белого списка (`image/gif`, `image/svg+xml`, …) → `400`
   *     с человеческим текстом (сервер не верит клиентскому `accept`);
   *   - картинка из списка больше 2 МБ → `413`.
   *
   * Тело ошибок — стандартное для Nest: `{ statusCode, message, error }`.
   */
  private assertImageAllowed(file: Express.Multer.File): void {
    const type = (file.mimetype || '').toLowerCase();
    if (!type.startsWith('image/')) return;

    if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException(
        'Такой формат изображения не подойдёт — загрузите PNG, JPEG или WebP',
      );
    }

    const size = file.size ?? file.buffer?.byteLength ?? 0;
    if (size > MAX_IMAGE_BYTES) {
      throw new PayloadTooLargeException('Файл больше 2 МБ — уменьшите изображение');
    }
  }

  private async pipeFile(
    fileKey: string,
    res: Response,
    disposition: 'inline' | 'attachment',
  ): Promise<void> {
    const info = await this.fileService.getFileInfo(fileKey);
    const stream = await this.fileService.getFileStream(fileKey);

    const contentType = info?.contentType || 'application/octet-stream';
    const fileName = info?.originalName || fileKey.split('/').pop() || 'file';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', buildContentDisposition(fileName, disposition));
    if (info?.size) {
      res.setHeader('Content-Length', info.size);
    }

    stream.on('error', (err) => {
      this.logger.error(`stream error for "${fileKey}": ${err.message}`);
      if (!res.headersSent) {
        res.status(404).end();
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  }
}