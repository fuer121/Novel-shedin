import { Body, Controller, Get, Header, Inject, Param, Patch, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { TaskService } from './task.service.js';
import { DifyService } from '../dify/dify.service.js';
import type { RowInput, SourceType } from './task.types.js';

@Controller('api')
export class TaskController {
  constructor(
    @Inject(TaskService) private readonly taskService: TaskService,
    @Inject(DifyService) private readonly difyService: DifyService,
  ) {}

  @Get('system/capabilities')
  capabilities() {
    return this.difyService.getCapabilities();
  }

  @Get('roles')
  listRoles() {
    return this.taskService.listRoles();
  }

  @Post('roles')
  createRole(@Body() body: { name: string }) {
    return this.taskService.createRole(body);
  }

  @Patch('roles/:roleId')
  renameRole(@Param('roleId') roleId: string, @Body() body: { name: string }) {
    return this.taskService.renameRole(roleId, body);
  }

  @Post('roles/:roleId/tasks')
  createRoleTask(@Param('roleId') roleId: string, @Body() body: { name: string; item_name?: string; standard_description?: string; source_type?: SourceType; rows: RowInput[] }) {
    return this.taskService.createTask({ ...body, role_id: roleId });
  }

  @Post('roles/:roleId/tasks/single-run')
  createRoleSingleRun(@Param('roleId') roleId: string, @Body() body: { name: string; item_name?: string; standard_description?: string; row: RowInput }) {
    return this.taskService.createSingleRun({ ...body, role_id: roleId });
  }

  @Get('roles/:roleId/tasks')
  listRoleTasks(@Param('roleId') roleId: string) {
    return this.taskService.listTasks(roleId);
  }

  @Get('roles/:roleId/tasks/:taskId')
  getRoleTask(@Param('roleId') roleId: string, @Param('taskId') taskId: string) {
    return this.taskService.getTask(taskId, roleId);
  }

  @Post('roles/:roleId/tasks/:taskId/run')
  runRoleTask(@Param('roleId') roleId: string, @Param('taskId') taskId: string) {
    return this.taskService.runTask(taskId, roleId);
  }

  @Post('roles/:roleId/tasks/:taskId/items/:itemId/regenerate')
  regenerateRoleItem(@Param('roleId') roleId: string, @Param('taskId') taskId: string, @Param('itemId') itemId: string, @Body() body: Partial<RowInput>) {
    return this.taskService.regenerate(taskId, itemId, roleId, hasRowInput(body) ? body as RowInput : undefined);
  }

  @Post('roles/:roleId/tasks/:taskId/standard/generate')
  generateRoleStandard(@Param('roleId') roleId: string, @Param('taskId') taskId: string) {
    return this.taskService.generateStandard(taskId, roleId);
  }

  @Post('roles/:roleId/tasks/:taskId/standard/:versionId/confirm-and-run')
  confirmRoleStandard(@Param('roleId') roleId: string, @Param('taskId') taskId: string, @Param('versionId') versionId: string) {
    return this.taskService.confirmStandardAndRun(taskId, versionId, roleId);
  }

  @Post('roles/:roleId/tasks/:taskId/standard/:versionId/confirm')
  confirmRoleStandardOnly(@Param('roleId') roleId: string, @Param('taskId') taskId: string, @Param('versionId') versionId: string) {
    return this.taskService.confirmStandard(taskId, versionId, roleId);
  }

  @Post('roles/:roleId/tasks/:taskId/dimensions/run')
  setRoleDimensionsAndRun(@Param('roleId') roleId: string, @Param('taskId') taskId: string, @Body() body: { source_type?: SourceType; rows: RowInput[] }) {
    return this.taskService.setDimensionsAndRun(taskId, body, roleId);
  }

  @Post('roles/:roleId/tasks/:taskId/items/:itemId/recompose')
  recomposeRoleItem(@Param('roleId') roleId: string, @Param('taskId') taskId: string, @Param('itemId') itemId: string) {
    return this.taskService.recompose(taskId, itemId, roleId);
  }

  @Post('tasks')
  createTask(@Body() body: { name: string; item_name?: string; standard_description?: string; source_type?: SourceType; rows: RowInput[] }) {
    return this.taskService.createTask(body);
  }

  @Post('tasks/single-run')
  createSingleRun(@Body() body: { name: string; item_name?: string; standard_description?: string; row: RowInput }) {
    return this.taskService.createSingleRun(body);
  }

  @Get('tasks')
  listTasks() {
    return this.taskService.listTasks();
  }

  @Get('tasks/:taskId')
  getTask(@Param('taskId') taskId: string) {
    return this.taskService.getTask(taskId);
  }

  @Post('tasks/:taskId/run')
  runTask(@Param('taskId') taskId: string) {
    return this.taskService.runTask(taskId);
  }

  @Post('tasks/:taskId/items/:itemId/regenerate')
  regenerate(@Param('taskId') taskId: string, @Param('itemId') itemId: string, @Body() body: Partial<RowInput>) {
    return this.taskService.regenerate(taskId, itemId, undefined, hasRowInput(body) ? body as RowInput : undefined);
  }

  @Post('tasks/:taskId/standard/generate')
  generateStandard(@Param('taskId') taskId: string) {
    return this.taskService.generateStandard(taskId);
  }

  @Post('tasks/:taskId/standard/:versionId/confirm-and-run')
  confirmStandard(@Param('taskId') taskId: string, @Param('versionId') versionId: string) {
    return this.taskService.confirmStandardAndRun(taskId, versionId);
  }

  @Post('tasks/:taskId/standard/:versionId/confirm')
  confirmStandardOnly(@Param('taskId') taskId: string, @Param('versionId') versionId: string) {
    return this.taskService.confirmStandard(taskId, versionId);
  }

  @Post('tasks/:taskId/dimensions/run')
  setDimensionsAndRun(@Param('taskId') taskId: string, @Body() body: { source_type?: SourceType; rows: RowInput[] }) {
    return this.taskService.setDimensionsAndRun(taskId, body);
  }

  @Post('tasks/:taskId/items/:itemId/recompose')
  recompose(@Param('taskId') taskId: string, @Param('itemId') itemId: string) {
    return this.taskService.recompose(taskId, itemId);
  }

  @Get('standard-images/:versionId')
  @Header('Cache-Control', 'private, max-age=86400')
  getStandardImage(@Param('versionId') versionId: string, @Res() res: Response) {
    const image = this.taskService.getStandardImage(versionId);
    res.setHeader('Content-Type', image.mime);
    res.send(image.buffer);
  }

  @Get('images/:attemptId/illustration')
  @Header('Cache-Control', 'private, max-age=86400')
  getIllustration(@Param('attemptId') attemptId: string, @Res() res: Response) {
    const image = this.taskService.getIllustration(attemptId);
    res.setHeader('Content-Type', image.mime);
    res.send(image.buffer);
  }

  @Get('images/:attemptId')
  @Header('Cache-Control', 'private, max-age=86400')
  getImage(@Param('attemptId') attemptId: string, @Res() res: Response) {
    const image = this.taskService.getImage(attemptId);
    res.setHeader('Content-Type', image.mime);
    res.send(image.buffer);
  }
}

function hasRowInput(body: Partial<RowInput> | undefined): boolean {
  return Boolean(body && Object.keys(body).length);
}
