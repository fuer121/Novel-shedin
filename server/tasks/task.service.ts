import { BadRequestException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { DatabaseService } from '../database.service.js';
import { DifyService } from '../dify/dify.service.js';
import type { AttemptStatus, AttemptView, ItemStatus, RoleSummary, RowInput, SourceType, TaskDetail, TaskItemView, TaskStatus, TaskSummary } from './task.types.js';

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

  createTask(input: { name: string; source_type?: SourceType; rows: RowInput[]; role_id?: string }): TaskDetail {
    const roleId = input.role_id || ADMIN_ROLE_ID;
    this.ensureRole(roleId);
    const rows = Array.isArray(input.rows) ? input.rows.map(normalizeRow).filter(Boolean) as RowInput[] : [];
    if (!rows.length) throw new BadRequestException('任务至少需要一行有效数据');
    const now = new Date().toISOString();
    const taskId = randomUUID();
    const db = this.db;
    const insertTask = db.prepare(`
      INSERT INTO tasks (id, role_id, name, source_type, status, total_count, success_count, failed_count, created_at, updated_at)
      VALUES (@id, @role_id, @name, @source_type, 'draft', @total_count, 0, 0, @created_at, @updated_at)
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
        created_at: now,
        updated_at: now,
      });
      rows.forEach((row, index) => insertItem.run({ id: randomUUID(), task_id: taskId, row_index: index + 1, ...row, created_at: now, updated_at: now }));
    })();
    return this.getTask(taskId, roleId);
  }

  createSingleRun(input: { name: string; row: RowInput; role_id?: string }): TaskDetail {
    const created = this.createTask({
      name: input.name || `单个生图任务 ${new Date().toLocaleString('zh-CN')}`,
      role_id: input.role_id,
      source_type: 'single',
      rows: [input.row],
    });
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
    const attemptsByItem = new Map<string, AttemptRow[]>();
    for (const attempt of attempts) {
      const list = attemptsByItem.get(attempt.item_id) || [];
      list.push(attempt);
      attemptsByItem.set(attempt.item_id, list);
    }
    return {
      ...toTaskSummary(task),
      items: items.map((item) => toItemView(item, attemptsByItem.get(item.id) || [])),
    };
  }

  runTask(taskId: string, roleId = ADMIN_ROLE_ID): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    const items = this.db
      .prepare("SELECT * FROM task_items WHERE task_id = ? AND current_attempt_id IS NULL AND status != 'running' ORDER BY row_index ASC")
      .all(taskId) as ItemRow[];
    if (!items.length) return this.getTask(taskId, roleId);
    this.updateTask(taskId, { status: 'running', updated_at: new Date().toISOString() });
    for (const item of items) {
      const attemptId = this.createAttempt(item);
      this.enqueue(() => this.executeAttempt(item.id, attemptId));
    }
    return this.getTask(taskId, roleId);
  }

  regenerate(taskId: string, itemId: string, roleId = ADMIN_ROLE_ID): TaskDetail {
    const task = this.findTask(taskId, roleId);
    if (!task) throw new NotFoundException('任务不存在');
    const item = this.db.prepare('SELECT * FROM task_items WHERE id = ? AND task_id = ?').get(itemId, taskId) as ItemRow | undefined;
    if (!item) throw new NotFoundException('任务行不存在');
    this.updateTask(taskId, { status: 'running', updated_at: new Date().toISOString() });
    const attemptId = this.createAttempt(item);
    this.enqueue(() => this.executeAttempt(itemId, attemptId));
    return this.getTask(taskId, roleId);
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

  private createAttempt(item: ItemRow): string {
    const attemptNo = Number((this.db.prepare('SELECT COALESCE(MAX(attempt_no), 0) as max_no FROM generation_attempts WHERE item_id = ?').get(item.id) as { max_no: number }).max_no) + 1;
    const now = new Date().toISOString();
    const id = randomUUID();
    this.db.prepare(`
      INSERT INTO generation_attempts (id, task_id, item_id, attempt_no, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `).run(id, item.task_id, item.id, attemptNo, now, now);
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
        ti.copywriting
      FROM generation_attempts ga
      JOIN task_items ti ON ti.id = ga.item_id
      WHERE ga.status IN ('pending', 'running')
    `).all() as Array<{
      attempt_id: string;
      task_id: string;
      item_id: string;
      attempt_status: AttemptStatus;
      attempt_created_at: string;
      current_attempt_id: string | null;
    } & RowInput>;
    if (!rows.length) return;

    const now = new Date().toISOString();
    const message = '本地服务重启导致本次调用状态丢失，请重新生成';
    const taskIds = new Set(rows.map((row) => row.task_id));
    const failedRows: typeof rows = [];
    for (const row of rows) {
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
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toItemView(row: ItemRow, attempts: AttemptRow[]): TaskItemView {
  return {
    id: row.id,
    row_index: row.row_index,
    image_name: row.image_name,
    item_description: row.item_description,
    visual_requirements: row.visual_requirements,
    copywriting: row.copywriting,
    status: row.status,
    current_attempt_id: row.current_attempt_id,
    error: row.error,
    created_at: row.created_at,
    updated_at: row.updated_at,
    attempts: attempts.map(toAttemptView),
  };
}

function toAttemptView(row: AttemptRow): AttemptView {
  return {
    id: row.id,
    attempt_no: row.attempt_no,
    status: row.status,
    dify_run_id: row.dify_run_id,
    source_image_url: row.source_image_url,
    image_url: row.image_base64 ? `/api/images/${row.id}` : null,
    image_mime: row.image_mime,
    error: row.error,
    duration_ms: row.duration_ms,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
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
