import { Module } from '@nestjs/common';
import { DatabaseService } from './database.service.js';
import { DifyService } from './dify/dify.service.js';
import { ImportController } from './import/import.controller.js';
import { TaskController } from './tasks/task.controller.js';
import { TaskService } from './tasks/task.service.js';

@Module({
  controllers: [ImportController, TaskController],
  providers: [DatabaseService, DifyService, TaskService],
})
export class AppModule {}
