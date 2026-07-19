import { Body, Controller, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { parseImportBuffer, parsePasteText } from '../utils/import-parser.js';

@Controller('api/import')
export class ImportController {
  @Post('preview')
  @UseInterceptors(FileInterceptor('file'))
  preview(@UploadedFile() file?: Express.Multer.File, @Body('pasteText') pasteText?: string) {
    if (file?.buffer) return parseImportBuffer(file.buffer, file.originalname);
    return parsePasteText(pasteText || '');
  }
}
