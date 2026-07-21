import { BadRequestException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { DatabaseService } from '../database.service.js';
import { DifyService } from '../dify/dify.service.js';
import type { AttemptStatus, AttemptView, ItemStatus, RoleSummary, RowInput, SourceType, StandardStatus, StandardVersionView, TaskDetail, TaskItemView, TaskPhase, TaskStatus, TaskSummary, WorkflowVersion } from './task.types.js';

const ADMIN_ROLE_ID = 'admin';

type RoleRow = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
};

type TaskRow = {
  id: string;
  role_id: string;
  name: string;
  source_type: SourceType;
  status: TaskStatus;
  total_count: number;
  success_count: number;
  failed_count: number;
  item_name: string;
  standard_description: string;
  workflow_version: WorkflowVersion;
  phase: TaskPhase;
  active_standard_version_id: string | null;
  created_at: string;
  updated_at: string;
};

type ItemRow = RowInput & {
  id: string;
  task_id: string;
  row_index: number;
  status: ItemStatus;
  current_attempt_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

type AttemptRow = {
  id: string;
  task_id: string;
  item_id: string;
  attempt_no: number;
  status: AttemptStatus;
  dify_run_id: string | null;
  source_image_url: string | null;
  image_mime: string | null;
  image_base64: string | null;
  raw_response: string | null;
  error: string | null;
  duration_ms: number | null;
  standard_version_id: string | null;
  illustration_source_url: string | null;
  illustration_mime: string | null;
  illustration_base64: string | null;
  page_title: string | null;
  body_text: string | null;
  compose_status: AttemptStatus | null;
  compose_raw_response: string | null;
  created_at: string;
  updated_at: string;
};

type StandardVersionRow = {
  id: string;
  task_id: string;
  version_no: number;
  status: StandardStatus;
  dify_run_id: string | null;
  source_image_url: string | null;
  public_image_url: string | null;
  image_mime: string | null;
  image_base64: string | null;
  visual_anchor_json: string | null;
  raw_response: string | null;
  error: string | null;
  duration_ms: number | null;
  created_at: string;
  updated_at: string;
};

@Injectable()
export class TaskService implements OnModuleInit {
  private active = 0;
  private readonly queue: Array<() => Promise<void>> = [];
  private readonly maxConcurrency = clamp(Number(process.env.BATCH_CONCURRENCY || 2), 1, 3);

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(DifyService) private readonly dify: DifyService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.recoverInterruptedStandards();
    await this.recoverInterruptedAttempts();
  }

  listRoles(): RoleSummary[] {
    const rows = this.db.prepare(`
      SELECT
        r.id,
        r.name,
        r.created_at,
        r.updated_at,
        COUNT(t.id) as task_count,
        SUM(CASE WHEN t.status = 'running' THEN 1 ELSE 0 END) as running_count
      FROM roles r
      LEFT JOIN tasks t ON t.role_id = r.id
      GROUP BY r.id
      ORDER BY CASE WHEN r.id = 'admin' THEN 0 ELSE 1 END, r.updated_at DESC
    `).all() as Array<RoleRow & { task_count: number; running_count: number | null }>;
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      task_count: row.task_count || 0,
      running_count: row.running_count || 0,
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
  }

  createRole(input: { name: string }): RoleSummary {
    const name = normalizeRoleName(input.name);
    const now = new Date().toISOString();
    const id = randomUUID();
    try {
      this.db.prepare('INSERT INTO roles (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, name, now, now);
    } catch (error) {
      if (isSqliteConstraint(error)) throw new BadRequestException('角色名称已存在');
      throw error;
    }
    return this.getRole(id);
  }

  renameRole(roleId: string, input: { name: string }): RoleSummary {
    const role = this.findRole(roleId);
    if (!role) throw new NotFoundException('角色不存在');
    if (role.id === ADMIN_ROLE_ID) throw new BadRequestException('admin 角色不可重命名');
    const name = normalizeRoleName(input.name);
    try {
      this.updateRole(role.id, { name, updated_at: new Date().toISOString() });
    } catch (error) {
      if (isSqliteConstraint(error)) throw new BadRequestException('角色名称已存在');
      throw error;
    }
    return this.getRole(role.id);
  }

  createTask(input: { name: string; source_type?: SourceType; rows: RowInput[]; role_id?: string; item_name?: string; standard_description?: string }): TaskDetail {
    const roleId = input.role_id || ADMIN_ROLE_ID;
    this.ensureRole(roleId);
    const rows = Array.isArray(input.rows) ? input.rows.map(normalizeRow).filter(Boolean) as RowInput[] : [];
    const now = new Date().toISOString();
    const taskId = randomUUID();
    const itemName = String(input.item_name || '').trim().slice(0, 120);
    const standardDescription = String(input.standard_description || '').trim().slice(0, 20000);
    const workflowVersion: WorkflowVersion = itemName && standardDescription ? 'v2' : 'legacy';
    if (!rows.length && workflowVersion !== 'v2') throw new BadRequestException('任务至少需要一行有效数据');
    const phase: TaskPhase = workflowVersion === 'v2' ? 'standard_pending' : 'legacy';
    const db = this.db;
    const insertTask = db.prepare(`
      INSERT INTO tasks (id, role_id, name, source_type, status, total_count, success_count, failed_count, item_name, standard_description, workflow_version, phase, active_standard_version_id, created_at, updated_at)
      VALUES (@id, @role_id, @name, @source_type, 'draft', @total_count, 0, 0, @item_name, @standard_description, @workflow_version, @phase, NULL, @created_at, @updated_at)
    `);
    const insertItem = db.prepare(`
      INSERT INTO task_items (id, task_id, row_index, image_name, item_description, visual_requirements, copywriting, status, current_attempt_id, error, created_at, updated_at)
      VALUES (@id, @task_id, @row_index, @image_name, @item_description, @visual_requirements, @copywriting, 'pending', NULL, NULL, @created_at, @updated_at)
    `);
    db.transaction(() => {
      insertTask.run({
        id: taskId,
        role_id: roleId,
        name: String(input.name || '').trim() || `批量生图任务 ${new Date().toLocaleString('zh-CN')}`,
        source_type: input.source_type || 'mixed',
        total_count: rows.length,
        item_name: itemName,
        standard_description: standardDescription,
        workflow_version: workflowVersion,
        phase,
        created_at: now,
        updated_at: now,
      });
      rows.forEach((row, index) => insertItem.run({ id: randomUUID(), task_id: taskId, row_index: index + 1, ...row, created_at: now, updated_at: now }));
    })();
    return this.getTask(taskId, roleId);
  }

  createSingleRun(input: { name: string; row: RowInput; role_id?: string; item_name?: string; standard_description?: string }): TaskDetail {
    const created = this.createTask({
      name: input.name || `单个生图任务 ${new Date().toLocaleString('zh-CN')}`,
      role_id: input.role_id,
      source_type: 'single',
      rows: [input.row],
      item_name: input.item_name,
      standard_description: input.standard_description,
    });
    if (created.workflow_version === 'v2') return this.generateStandard(created.id, created.role_id);
    return this.runTask(created.id, created.role_id);
  }

  listTasks(roleId = ADMIN_ROLE_ID): TaskSummary[] {
    this.ensureRole(roleId);
    const rows = this.db.prepare('SELECT * FROM tasks WHERE role_id = ? ORDER BY updated_at DESC').all(roleId) as TaskRow[];
    return rows.map(toTaskSummary);
  }

  getTask(taskId: string, roleId = ADMIN_ROLE_ID): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    const items = this.db.prepare('SELECT * FROM task_items WHERE task_id = ? ORDER BY row_index ASC').all(taskId) as ItemRow[];
    const attempts = this.db.prepare('SELECT * FROM generation_attempts WHERE task_id = ? ORDER BY attempt_no DESC, created_at DESC').all(taskId) as AttemptRow[];
    const standardVersions = this.db.prepare('SELECT * FROM standard_versions WHERE task_id = ? ORDER BY version_no DESC').all(taskId) as StandardVersionRow[];
    const attemptsByItem = new Map<string, AttemptRow[]>();
    for (const attempt of attempts) {
      const list = attemptsByItem.get(attempt.item_id) || [];
      list.push(attempt);
      attemptsByItem.set(attempt.item_id, list);
    }
    return {
      ...toTaskSummary(task),
      items: items.map((item) => toItemView(item, attemptsByItem.get(item.id) || [], task.active_standard_version_id)),
      standard_versions: standardVersions.map(toStandardVersionView),
    };
  }

  runTask(taskId: string, roleId = ADMIN_ROLE_ID): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    if (task.workflow_version === 'v2' && !task.active_standard_version_id) throw new BadRequestException('请先确认标准形象');
    if (task.workflow_version === 'legacy' && task.phase === 'legacy' && task.status !== 'draft') throw new BadRequestException('历史任务仅支持回看');
    const items = this.db
      .prepare("SELECT * FROM task_items WHERE task_id = ? AND current_attempt_id IS NULL AND status != 'running' ORDER BY row_index ASC")
      .all(taskId) as ItemRow[];
    if (!items.length) return this.getTask(taskId, roleId);
    this.updateTask(taskId, {
      status: 'running',
      ...(task.workflow_version === 'v2' ? { phase: 'dimension_generating' as const } : {}),
      updated_at: new Date().toISOString(),
    });
    for (const item of items) {
      const attemptId = this.createAttempt(item, task.active_standard_version_id);
      this.enqueue(() => this.executeAttempt(item.id, attemptId));
    }
    return this.getTask(taskId, roleId);
  }

  regenerate(taskId: string, itemId: string, roleId = ADMIN_ROLE_ID, input?: RowInput): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    if (task.workflow_version === 'v2' && !task.active_standard_version_id) throw new BadRequestException('请先确认标准形象');
    if (task.workflow_version === 'legacy' && task.phase === 'legacy' && task.status !== 'draft') throw new BadRequestException('历史任务仅支持回看');
    const item = this.db.prepare('SELECT * FROM task_items WHERE id = ? AND task_id = ?').get(itemId, taskId) as ItemRow | undefined;
    if (!item) throw new NotFoundException('任务行不存在');
    const nextInput = input ? normalizeRow(input) : null;
    if (input && !nextInput) throw new BadRequestException('请填写图片名称、主体描述和文案');
    const now = new Date().toISOString();
    if (nextInput) this.updateItem(itemId, { ...nextInput, updated_at: now });
    this.updateTask(taskId, { status: 'running', phase: task.workflow_version === 'v2' ? 'dimension_generating' : task.phase, updated_at: now });
    const updatedItem = nextInput ? { ...item, ...nextInput, updated_at: now } : item;
    const attemptId = this.createAttempt(updatedItem, task.active_standard_version_id);
    this.enqueue(() => this.executeAttempt(itemId, attemptId));
    return this.getTask(taskId, roleId);
  }

  generateStandard(taskId: string, roleId = ADMIN_ROLE_ID): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    if (task.workflow_version !== 'v2') throw new BadRequestException('历史任务仅支持回看');
    const generating = this.db.prepare("SELECT 1 FROM standard_versions WHERE task_id = ? AND status IN ('pending', 'running') LIMIT 1").get(taskId);
    if (generating) throw new BadRequestException('标准形象正在生成，请稍候');
    const versionNo = Number((this.db.prepare('SELECT COALESCE(MAX(version_no), 0) AS max_no FROM standard_versions WHERE task_id = ?').get(taskId) as { max_no: number }).max_no) + 1;
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO standard_versions (id, task_id, version_no, status, created_at, updated_at)
      VALUES (?, ?, ?, 'pending', ?, ?)
    `).run(id, taskId, versionNo, now, now);
    this.updateTask(taskId, { status: 'running', phase: 'standard_generating', updated_at: now });
    this.enqueue(() => this.executeStandard(taskId, id));
    return this.getTask(taskId, roleId);
  }

  confirmStandardAndRun(taskId: string, versionId: string, roleId = ADMIN_ROLE_ID): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    const version = this.db.prepare('SELECT * FROM standard_versions WHERE id = ? AND task_id = ?').get(versionId, taskId) as StandardVersionRow | undefined;
    if (!version || version.status !== 'ready') throw new BadRequestException('标准形象尚未生成完成');
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.prepare("UPDATE standard_versions SET status = CASE WHEN id = ? THEN 'confirmed' WHEN status = 'confirmed' THEN 'ready' ELSE status END, updated_at = ? WHERE task_id = ?").run(versionId, now, taskId);
      this.db.prepare("UPDATE task_items SET current_attempt_id = NULL, status = 'pending', error = NULL, updated_at = ? WHERE task_id = ?").run(now, taskId);
      this.updateTask(taskId, { active_standard_version_id: versionId, status: 'running', phase: 'dimension_generating', success_count: 0, failed_count: 0, updated_at: now });
    })();
    return this.runTask(taskId, roleId);
  }

  confirmStandard(taskId: string, versionId: string, roleId = ADMIN_ROLE_ID): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    const version = this.db.prepare('SELECT * FROM standard_versions WHERE id = ? AND task_id = ?').get(versionId, taskId) as StandardVersionRow | undefined;
    if (!version || version.status !== 'ready') throw new BadRequestException('标准形象尚未生成完成');
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.prepare("UPDATE standard_versions SET status = CASE WHEN id = ? THEN 'confirmed' WHEN status = 'confirmed' THEN 'ready' ELSE status END, updated_at = ? WHERE task_id = ?").run(versionId, now, taskId);
      this.updateTask(taskId, { active_standard_version_id: versionId, status: 'draft', phase: 'standard_review', updated_at: now });
    })();
    return this.getTask(taskId, roleId);
  }

  setDimensionsAndRun(taskId: string, input: { source_type?: SourceType; rows: RowInput[] }, roleId = ADMIN_ROLE_ID): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    if (task.workflow_version !== 'v2') throw new BadRequestException('历史任务仅支持回看');
    if (!task.active_standard_version_id) throw new BadRequestException('请先确认标准形象');
    const rows = Array.isArray(input.rows) ? input.rows.map(normalizeRow).filter(Boolean) as RowInput[] : [];
    if (!rows.length) throw new BadRequestException('请上传至少一行有效维度数据');
    const now = new Date().toISOString();
    const existing = this.db.prepare('SELECT COUNT(*) AS count, COALESCE(MAX(row_index), 0) AS max_row_index FROM task_items WHERE task_id = ?').get(taskId) as { count: number; max_row_index: number };
    const insertItem = this.db.prepare(`
      INSERT INTO task_items (id, task_id, row_index, image_name, item_description, visual_requirements, copywriting, status, current_attempt_id, error, created_at, updated_at)
      VALUES (@id, @task_id, @row_index, @image_name, @item_description, @visual_requirements, @copywriting, 'pending', NULL, NULL, @created_at, @updated_at)
    `);
    this.db.transaction(() => {
      rows.forEach((row, index) => insertItem.run({ id: randomUUID(), task_id: taskId, row_index: existing.max_row_index + index + 1, ...row, created_at: now, updated_at: now }));
      this.updateTask(taskId, {
        source_type: mergeSourceType(task.source_type, input.source_type || 'file', existing.count > 0),
        total_count: existing.count + rows.length,
        status: 'draft',
        updated_at: now,
      });
    })();
    return this.runTask(taskId, roleId);
  }

  recompose(taskId: string, itemId: string, roleId = ADMIN_ROLE_ID): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    if (!task.active_standard_version_id) throw new BadRequestException('请先确认标准形象');
    const item = this.db.prepare('SELECT * FROM task_items WHERE id = ? AND task_id = ?').get(itemId, taskId) as ItemRow | undefined;
    if (!item) throw new NotFoundException('任务行不存在');
    const attempt = this.db.prepare(`
      SELECT * FROM generation_attempts
      WHERE item_id = ? AND standard_version_id = ? AND illustration_base64 IS NOT NULL
      ORDER BY attempt_no DESC LIMIT 1
    `).get(itemId, task.active_standard_version_id) as AttemptRow | undefined;
    if (!attempt) throw new BadRequestException('没有可重新合成的维度图');
    const now = new Date().toISOString();
    this.updateTask(taskId, { status: 'running', phase: 'dimension_generating', updated_at: now });
    this.updateItem(itemId, { status: 'running', error: null, updated_at: now });
    this.updateAttempt(attempt.id, { status: 'running', compose_status: 'pending', error: null, updated_at: now });
    this.enqueue(() => this.executeCompose(item, attempt.id));
    return this.getTask(taskId, roleId);
  }

  getStandardImage(versionId: string): { mime: string; buffer: Buffer } {
    const row = this.db.prepare('SELECT image_mime, image_base64 FROM standard_versions WHERE id = ?').get(versionId) as { image_mime: string | null; image_base64: string | null } | undefined;
    if (!row?.image_mime || !row.image_base64) throw new NotFoundException('标准图片不存在或尚未生成');
    return { mime: row.image_mime, buffer: Buffer.from(row.image_base64, 'base64') };
  }

  getIllustration(attemptId: string): { mime: string; buffer: Buffer } {
    const row = this.db.prepare('SELECT illustration_mime, illustration_base64 FROM generation_attempts WHERE id = ?').get(attemptId) as { illustration_mime: string | null; illustration_base64: string | null } | undefined;
    if (!row?.illustration_mime || !row.illustration_base64) throw new NotFoundException('维度图片不存在或尚未生成');
    return { mime: row.illustration_mime, buffer: Buffer.from(row.illustration_base64, 'base64') };
  }

  getImage(attemptId: string): { mime: string; buffer: Buffer } {
    const attempt = this.db.prepare('SELECT image_mime, image_base64 FROM generation_attempts WHERE id = ?').get(attemptId) as Pick<AttemptRow, 'image_mime' | 'image_base64'> | undefined;
    if (!attempt?.image_base64 || !attempt.image_mime) throw new NotFoundException('图片不存在或尚未生成');
    return { mime: attempt.image_mime, buffer: Buffer.from(attempt.image_base64, 'base64') };
  }

  private async executeAttempt(itemId: string, attemptId: string): Promise<void> {
    const started = Date.now();
    const item = this.db.prepare('SELECT * FROM task_items WHERE id = ?').get(itemId) as ItemRow | undefined;
    if (!item) return;
    const task = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(item.task_id) as TaskRow | undefined;
    if (!task) return;
    if (task.workflow_version === 'v2') {
      await this.executeDimension(item, attemptId, task, started);
      return;
    }
    const now = new Date().toISOString();
    this.updateItem(itemId, { status: 'running', updated_at: now });
    this.updateAttempt(attemptId, { status: 'running', updated_at: now });
    try {
      const result = await this.dify.runWorkflow({
        image_name: item.image_name,
        item_description: item.item_description,
        visual_requirements: item.visual_requirements,
        copywriting: item.copywriting,
      });
      const finished = new Date().toISOString();
      this.updateAttempt(attemptId, {
        status: 'succeeded',
        dify_run_id: result.runId,
        source_image_url: result.sourceImageUrl,
        image_mime: result.imageMime,
        image_base64: result.imageBase64,
        raw_response: JSON.stringify(result.rawResponse),
        duration_ms: Date.now() - started,
        updated_at: finished,
      });
      this.updateItem(itemId, { status: 'succeeded', current_attempt_id: attemptId, error: null, updated_at: finished });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const existingCurrent = item.current_attempt_id;
      const failedStatus: ItemStatus = existingCurrent ? 'succeeded' : 'failed';
      const finished = new Date().toISOString();
      this.updateAttempt(attemptId, {
        status: 'failed',
        error: message,
        duration_ms: Date.now() - started,
        updated_at: finished,
      });
      this.updateItem(itemId, { status: failedStatus, error: existingCurrent ? null : message, updated_at: finished });
    } finally {
      this.refreshTaskStats(item.task_id);
    }
  }

  private async executeStandard(taskId: string, versionId: string): Promise<void> {
    const started = Date.now();
    const task = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as TaskRow | undefined;
    if (!task) return;
    const now = new Date().toISOString();
    this.updateStandardVersion(versionId, { status: 'running', updated_at: now });
    try {
      const result = await this.dify.generateStandard({ item_name: task.item_name, standard_description: task.standard_description });
      const finished = new Date().toISOString();
      this.updateStandardVersion(versionId, {
        status: 'ready',
        dify_run_id: result.runId,
        source_image_url: result.sourceImageUrl,
        public_image_url: result.publicImageUrl,
        image_mime: result.imageMime,
        image_base64: result.imageBase64,
        visual_anchor_json: JSON.stringify(result.visualAnchor),
        raw_response: JSON.stringify(result.rawResponse),
        error: null,
        duration_ms: Date.now() - started,
        updated_at: finished,
      });
      this.updateTask(taskId, { status: 'draft', phase: 'standard_review', updated_at: finished });
    } catch (error) {
      const finished = new Date().toISOString();
      const message = error instanceof Error ? error.message : String(error);
      this.updateStandardVersion(versionId, { status: 'failed', error: message, duration_ms: Date.now() - started, updated_at: finished });
      this.updateTask(taskId, { status: 'failed', phase: 'standard_pending', updated_at: finished });
    }
  }

  private async executeDimension(item: ItemRow, attemptId: string, task: TaskRow, started: number): Promise<void> {
    const version = this.db.prepare('SELECT * FROM standard_versions WHERE id = ?').get(task.active_standard_version_id) as StandardVersionRow | undefined;
    if (!version?.public_image_url) {
      this.failAttempt(item, attemptId, '标准形象缺少可访问的公网地址', started);
      return;
    }
    const now = new Date().toISOString();
    this.updateItem(item.id, { status: 'running', updated_at: now });
    this.updateAttempt(attemptId, { status: 'running', updated_at: now });
    try {
      const result = await this.dify.generateDimension({
        standard_image_url: version.public_image_url,
        visual_anchor: parseObject(version.visual_anchor_json),
        image_name: item.image_name,
        item_description: item.item_description,
        visual_requirements: item.visual_requirements,
        copywriting: item.copywriting,
      });
      const finished = new Date().toISOString();
      this.updateAttempt(attemptId, {
        dify_run_id: result.runId,
        illustration_source_url: result.sourceImageUrl,
        illustration_mime: result.imageMime,
        illustration_base64: result.imageBase64,
        page_title: result.pageTitle,
        body_text: result.body,
        raw_response: JSON.stringify(result.rawResponse),
        compose_status: 'pending',
        duration_ms: Date.now() - started,
        updated_at: finished,
      });
      await this.executeCompose(item, attemptId);
    } catch (error) {
      this.failAttempt(item, attemptId, error instanceof Error ? error.message : String(error), started);
    }
  }

  private async executeCompose(item: ItemRow, attemptId: string): Promise<void> {
    const attempt = this.db.prepare('SELECT * FROM generation_attempts WHERE id = ?').get(attemptId) as AttemptRow | undefined;
    if (!attempt?.illustration_base64 || !attempt.illustration_mime) return;
    const started = Date.now();
    const now = new Date().toISOString();
    this.updateAttempt(attemptId, { status: 'running', compose_status: 'running', updated_at: now });
    try {
      const result = await this.dify.compose({
        illustrationBase64: attempt.illustration_base64,
        illustrationMime: attempt.illustration_mime,
        targetName: item.image_name,
        pageTitle: attempt.page_title || item.image_name,
        body: attempt.body_text || item.copywriting,
      });
      const finished = new Date().toISOString();
      this.updateAttempt(attemptId, {
        status: 'succeeded',
        compose_status: 'succeeded',
        source_image_url: result.sourceImageUrl,
        image_mime: result.imageMime,
        image_base64: result.imageBase64,
        compose_raw_response: JSON.stringify(result.rawResponse),
        error: null,
        duration_ms: (attempt.duration_ms || 0) + Date.now() - started,
        updated_at: finished,
      });
      this.updateItem(item.id, { status: 'succeeded', current_attempt_id: attemptId, error: null, updated_at: finished });
    } catch (error) {
      const finished = new Date().toISOString();
      const message = error instanceof Error ? error.message : String(error);
      this.updateAttempt(attemptId, { status: 'failed', compose_status: 'failed', error: message, updated_at: finished });
      this.updateItem(item.id, { status: 'failed', error: message, updated_at: finished });
    } finally {
      this.refreshTaskStats(item.task_id);
    }
  }

  private failAttempt(item: ItemRow, attemptId: string, message: string, started: number): void {
    const finished = new Date().toISOString();
    this.updateAttempt(attemptId, { status: 'failed', error: message, duration_ms: Date.now() - started, updated_at: finished });
    this.updateItem(item.id, { status: item.current_attempt_id ? 'succeeded' : 'failed', error: item.current_attempt_id ? null : message, updated_at: finished });
    this.refreshTaskStats(item.task_id);
  }

  private createAttempt(item: ItemRow, standardVersionId: string | null = null): string {
    const attemptNo = Number((this.db.prepare('SELECT COALESCE(MAX(attempt_no), 0) as max_no FROM generation_attempts WHERE item_id = ?').get(item.id) as { max_no: number }).max_no) + 1;
    const now = new Date().toISOString();
    const id = randomUUID();
    this.db.prepare(`
      INSERT INTO generation_attempts (id, task_id, item_id, attempt_no, status, standard_version_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
    `).run(id, item.task_id, item.id, attemptNo, standardVersionId, now, now);
    this.updateItem(item.id, { status: 'running', updated_at: now });
    return id;
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue.push(task);
    this.pump();
  }

  private pump(): void {
    while (this.active < this.maxConcurrency && this.queue.length) {
      const task = this.queue.shift();
      if (!task) return;
      this.active += 1;
      Promise.resolve()
        .then(task)
        .finally(() => {
          this.active -= 1;
          this.pump();
        });
    }
  }

  private refreshTaskStats(taskId: string): void {
    const stats = this.db.prepare(`
      SELECT
        COUNT(*) as total_count,
        SUM(CASE WHEN current_attempt_id IS NOT NULL THEN 1 ELSE 0 END) as success_count,
        SUM(CASE WHEN current_attempt_id IS NULL AND status = 'failed' THEN 1 ELSE 0 END) as failed_count,
        SUM(CASE WHEN status = 'running' OR EXISTS (
          SELECT 1 FROM generation_attempts ga WHERE ga.item_id = task_items.id AND ga.status IN ('pending', 'running')
        ) THEN 1 ELSE 0 END) as active_count
      FROM task_items WHERE task_id = ?
    `).get(taskId) as { total_count: number; success_count: number; failed_count: number; active_count: number };
    let status: TaskStatus = 'draft';
    if (stats.active_count > 0) status = 'running';
    else if (stats.success_count === stats.total_count) status = 'succeeded';
    else if (stats.success_count > 0 && stats.failed_count > 0) status = 'partial_failed';
    else if (stats.failed_count > 0) status = 'failed';
    this.updateTask(taskId, {
      status,
      phase: status === 'running' ? 'dimension_generating' : 'complete',
      total_count: stats.total_count,
      success_count: stats.success_count || 0,
      failed_count: stats.failed_count || 0,
      updated_at: new Date().toISOString(),
    });
  }

  private get db(): Database.Database {
    return this.database.connection;
  }

  private getRole(roleId: string): RoleSummary {
    const rows = this.listRoles();
    const role = rows.find((item) => item.id === roleId);
    if (!role) throw new NotFoundException('角色不存在');
    return role;
  }

  private ensureRole(roleId: string): void {
    if (!this.findRole(roleId)) throw new NotFoundException('角色不存在');
  }

  private findRole(roleId: string): RoleRow | undefined {
    return this.db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId) as RoleRow | undefined;
  }

  private findTask(taskId: string, roleId: string): TaskRow | undefined {
    return this.db.prepare('SELECT * FROM tasks WHERE id = ? AND role_id = ?').get(taskId, roleId) as TaskRow | undefined;
  }

  private updateRole(roleId: string, patch: Partial<RoleRow>): void {
    updateById(this.db, 'roles', roleId, patch);
  }

  private updateTask(taskId: string, patch: Partial<TaskRow>): void {
    updateById(this.db, 'tasks', taskId, patch);
  }

  private updateItem(itemId: string, patch: Partial<ItemRow>): void {
    updateById(this.db, 'task_items', itemId, patch);
  }

  private updateAttempt(attemptId: string, patch: Partial<AttemptRow>): void {
    updateById(this.db, 'generation_attempts', attemptId, patch);
  }

  private updateStandardVersion(versionId: string, patch: Partial<StandardVersionRow>): void {
    updateById(this.db, 'standard_versions', versionId, patch);
  }

  private recoverInterruptedStandards(): void {
    const rows = this.db.prepare("SELECT * FROM standard_versions WHERE status IN ('pending', 'running')").all() as StandardVersionRow[];
    if (!rows.length) return;
    const now = new Date().toISOString();
    const message = '本地服务重启导致标准图生成状态丢失，请重新生成';
    this.db.transaction(() => {
      for (const row of rows) {
        this.updateStandardVersion(row.id, { status: 'failed', error: message, updated_at: now });
        this.updateTask(row.task_id, { status: 'failed', phase: 'standard_pending', updated_at: now });
      }
    })();
  }

  private async recoverInterruptedAttempts(): Promise<void> {
    const rows = this.db.prepare(`
      SELECT
        ga.id as attempt_id,
        ga.task_id,
        ga.item_id,
        ga.status as attempt_status,
        ga.created_at as attempt_created_at,
        ti.current_attempt_id,
        ti.image_name,
        ti.item_description,
        ti.visual_requirements,
        ti.copywriting,
        t.workflow_version,
        ga.illustration_base64
      FROM generation_attempts ga
      JOIN task_items ti ON ti.id = ga.item_id
      JOIN tasks t ON t.id = ga.task_id
      WHERE ga.status IN ('pending', 'running')
    `).all() as Array<{
      attempt_id: string;
      task_id: string;
      item_id: string;
      attempt_status: AttemptStatus;
      attempt_created_at: string;
      current_attempt_id: string | null;
      workflow_version: WorkflowVersion;
      illustration_base64: string | null;
    } & RowInput>;
    if (!rows.length) return;

    const now = new Date().toISOString();
    const message = '本地服务重启导致本次调用状态丢失，请重新生成';
    const taskIds = new Set(rows.map((row) => row.task_id));
    const failedRows: typeof rows = [];
    for (const row of rows) {
      if (row.workflow_version === 'v2') {
        if (row.illustration_base64) {
          const item = this.db.prepare('SELECT * FROM task_items WHERE id = ?').get(row.item_id) as ItemRow | undefined;
          if (item) {
            this.updateAttempt(row.attempt_id, { status: 'pending', compose_status: 'pending', error: null, updated_at: now });
            this.updateItem(row.item_id, { status: 'running', error: null, updated_at: now });
            this.enqueue(() => this.executeCompose(item, row.attempt_id));
            continue;
          }
        }
        failedRows.push(row);
        continue;
      }
      if (row.attempt_status !== 'running') {
        failedRows.push(row);
        continue;
      }
      try {
        const recovered = await this.dify.recoverWorkflowResult({
          image_name: row.image_name,
          item_description: row.item_description,
          visual_requirements: row.visual_requirements,
          copywriting: row.copywriting,
        }, row.attempt_created_at);
        if (!recovered) {
          failedRows.push(row);
          continue;
        }
        const finished = new Date().toISOString();
        this.updateAttempt(row.attempt_id, {
          status: 'succeeded',
          dify_run_id: recovered.runId,
          source_image_url: recovered.sourceImageUrl,
          image_mime: recovered.imageMime,
          image_base64: recovered.imageBase64,
          raw_response: JSON.stringify(recovered.rawResponse),
          error: null,
          updated_at: finished,
        });
        this.updateItem(row.item_id, { status: 'succeeded', current_attempt_id: row.attempt_id, error: null, updated_at: finished });
      } catch {
        failedRows.push(row);
      }
    }

    this.db.transaction(() => {
      for (const row of failedRows) {
        this.updateAttempt(row.attempt_id, { status: 'failed', error: message, updated_at: now });
        if (row.current_attempt_id) {
          this.updateItem(row.item_id, { status: 'succeeded', error: null, updated_at: now });
        } else {
          this.updateItem(row.item_id, { status: 'failed', error: message, updated_at: now });
        }
      }
    })();
    for (const taskId of taskIds) this.refreshTaskStats(taskId);
  }
}

function mergeSourceType(current: SourceType, incoming: SourceType, hasExistingItems: boolean): SourceType {
  if (!hasExistingItems) return incoming;
  return current === incoming ? current : 'mixed';
}

function toTaskSummary(row: TaskRow): TaskSummary {
  return {
    id: row.id,
    role_id: row.role_id,
    name: row.name,
    source_type: row.source_type,
    status: row.status,
    total_count: row.total_count,
    success_count: row.success_count,
    failed_count: row.failed_count,
    item_name: row.item_name || '',
    standard_description: row.standard_description || '',
    workflow_version: row.workflow_version || 'legacy',
    phase: row.phase || 'legacy',
    active_standard_version_id: row.active_standard_version_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toItemView(row: ItemRow, attempts: AttemptRow[], activeStandardVersionId: string | null): TaskItemView {
  const current = attempts.find((attempt) => attempt.id === row.current_attempt_id);
  const latestIllustration = attempts.find((attempt) => attempt.illustration_base64 && (!activeStandardVersionId || attempt.standard_version_id === activeStandardVersionId));
  return {
    id: row.id,
    row_index: row.row_index,
    image_name: row.image_name,
    item_description: row.item_description,
    visual_requirements: row.visual_requirements,
    copywriting: row.copywriting,
    status: row.status,
    current_attempt_id: row.current_attempt_id,
    image_url: current?.image_base64 ? `/api/images/${current.id}` : null,
    illustration_url: latestIllustration ? `/api/images/${latestIllustration.id}/illustration` : null,
    error: row.error,
    created_at: row.created_at,
    updated_at: row.updated_at,
    attempts: attempts.map((attempt) => toAttemptView(attempt, activeStandardVersionId)),
  };
}

function toAttemptView(row: AttemptRow, activeStandardVersionId: string | null): AttemptView {
  return {
    id: row.id,
    attempt_no: row.attempt_no,
    status: row.status,
    dify_run_id: row.dify_run_id,
    source_image_url: row.source_image_url,
    image_url: row.image_base64 ? `/api/images/${row.id}` : null,
    image_mime: row.image_mime,
    illustration_url: row.illustration_base64 ? `/api/images/${row.id}/illustration` : null,
    compose_status: row.compose_status,
    standard_version_id: row.standard_version_id,
    stale: Boolean(row.standard_version_id && activeStandardVersionId && row.standard_version_id !== activeStandardVersionId),
    error: row.error,
    duration_ms: row.duration_ms,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toStandardVersionView(row: StandardVersionRow): StandardVersionView {
  return {
    id: row.id,
    version_no: row.version_no,
    status: row.status,
    dify_run_id: row.dify_run_id,
    source_image_url: row.source_image_url,
    public_image_url: row.public_image_url,
    image_url: row.image_base64 ? `/api/standard-images/${row.id}` : null,
    image_mime: row.image_mime,
    visual_anchor: parseObject(row.visual_anchor_json),
    error: row.error,
    duration_ms: row.duration_ms,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function parseObject(value: string | null): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function normalizeRow(row: RowInput): RowInput | null {
  const next: RowInput = {
    image_name: String(row.image_name || '').trim().slice(0, 48),
    item_description: String(row.item_description || '').trim().slice(0, 20000),
    visual_requirements: String(row.visual_requirements || '').trim().slice(0, 20000),
    copywriting: String(row.copywriting || '').trim().slice(0, 100000),
  };
  return next.image_name && next.item_description && next.copywriting ? next : null;
}

function normalizeRoleName(value: string): string {
  const name = String(value || '').trim().slice(0, 40);
  if (!name) throw new BadRequestException('角色名称不能为空');
  return name;
}

function isSqliteConstraint(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && String((error as { code?: unknown }).code).startsWith('SQLITE_CONSTRAINT'));
}

function updateById(db: Database.Database, table: string, id: string, patch: Record<string, unknown>): void {
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
  if (!entries.length) return;
  const setSql = entries.map(([key]) => `${key} = @${key}`).join(', ');
  db.prepare(`UPDATE ${table} SET ${setSql} WHERE id = @id`).run({ ...Object.fromEntries(entries), id });
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}
