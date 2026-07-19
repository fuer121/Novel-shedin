import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../server/database.service.js';
import { TaskService } from '../server/tasks/task.service.js';
import type { RowInput } from '../server/tasks/task.types.js';
import type { WorkflowResult } from '../server/dify/dify.service.js';

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';

class FakeDify {
  active = 0;
  failNames = new Set<string>();
  recoveries = new Map<string, WorkflowResult>();
  maxActive = 0;
  shouldFail = false;

  async runWorkflow(input: RowInput): Promise<WorkflowResult> {
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    await new Promise((resolve) => setTimeout(resolve, 20));
    this.active -= 1;
    if (this.shouldFail || this.failNames.has(input.image_name)) throw new Error('mock Dify failed');
    return {
      runId: `run-${input.image_name}`,
      sourceImageUrl: `https://example.com/${encodeURIComponent(input.image_name)}.png`,
      imageMime: 'image/png',
      imageBase64: PNG_1X1,
      rawResponse: { data: { outputs: { result: 'ok' } } },
    };
  }

  async recoverWorkflowResult(input: RowInput): Promise<WorkflowResult | null> {
    return this.recoveries.get(input.image_name) || null;
  }
}

describe('TaskService', () => {
  let tmpDir: string;
  let db: DatabaseService;
  let fake: FakeDify;
  let service: TaskService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jianlai-task-admin-'));
    process.env.DB_PATH = path.join(tmpDir, 'app.sqlite');
    process.env.BATCH_CONCURRENCY = '2';
    db = new DatabaseService();
    db.onModuleInit();
    fake = new FakeDify();
    service = new TaskService(db, fake as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('runs queued items with max concurrency 2', async () => {
    const task = service.createTask({ name: '并发测试', rows: rows(4), source_type: 'paste' });
    service.runTask(task.id);
    const completed = await waitForTask(service, task.id);
    expect(completed.status).toBe('succeeded');
    expect(completed.success_count).toBe(4);
    expect(fake.maxActive).toBeLessThanOrEqual(2);
  });

  it('creates the default admin role', () => {
    const roles = service.listRoles();
    expect(roles[0].id).toBe('admin');
    expect(roles[0].name).toBe('admin');
  });

  it('migrates legacy tasks into admin role', () => {
    const legacyPath = path.join(tmpDir, 'legacy.sqlite');
    const legacy = new Database(legacyPath);
    legacy.exec(`
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        source_type TEXT NOT NULL,
        status TEXT NOT NULL,
        total_count INTEGER NOT NULL DEFAULT 0,
        success_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO tasks (id, name, source_type, status, total_count, success_count, failed_count, created_at, updated_at)
      VALUES ('legacy-task', '旧任务', 'file', 'draft', 0, 0, 0, '2026-07-10T00:00:00.000Z', '2026-07-10T00:00:00.000Z');
    `);
    legacy.close();

    process.env.DB_PATH = legacyPath;
    const migrated = new DatabaseService();
    migrated.onModuleInit();
    const task = migrated.connection.prepare('SELECT id, role_id FROM tasks WHERE id = ?').get('legacy-task') as { id: string; role_id: string };
    const admin = migrated.connection.prepare('SELECT id, name FROM roles WHERE id = ?').get('admin') as { id: string; name: string };
    expect(task.role_id).toBe('admin');
    expect(admin.name).toBe('admin');
  });

  it('creates and renames roles with validation', () => {
    const role = service.createRole({ name: '运营A' });
    expect(role.name).toBe('运营A');

    const renamed = service.renameRole(role.id, { name: '运营一组' });
    expect(renamed.name).toBe('运营一组');
    expect(() => service.createRole({ name: '' })).toThrow('角色名称不能为空');
    expect(() => service.createRole({ name: '运营一组' })).toThrow('角色名称已存在');
    expect(() => service.renameRole('admin', { name: '管理员' })).toThrow('admin 角色不可重命名');
  });

  it('isolates tasks by role scope', () => {
    const roleA = service.createRole({ name: '运营A' });
    const roleB = service.createRole({ name: '运营B' });
    const taskA = service.createTask({ name: 'A 任务', rows: rows(1), source_type: 'paste', role_id: roleA.id });
    const taskB = service.createTask({ name: 'B 任务', rows: rows(1), source_type: 'paste', role_id: roleB.id });

    expect(service.listTasks(roleA.id).map((task) => task.id)).toEqual([taskA.id]);
    expect(service.listTasks(roleB.id).map((task) => task.id)).toEqual([taskB.id]);
    expect(service.getTask(taskA.id, roleA.id).id).toBe(taskA.id);
    expect(() => service.getTask(taskA.id, roleB.id)).toThrow('任务不存在');
    expect(() => service.runTask(taskA.id, roleB.id)).toThrow('任务不存在');
    expect(() => service.regenerate(taskA.id, taskA.items[0].id, roleB.id)).toThrow('任务不存在');
  });

  it('creates a single-run task and queues it immediately', async () => {
    const task = service.createSingleRun({ name: '单个测试', row: rows(1)[0] });
    expect(task.source_type).toBe('single');
    expect(task.total_count).toBe(1);
    expect(task.status).toBe('running');

    const completed = await waitForTask(service, task.id);
    expect(completed.status).toBe('succeeded');
    expect(completed.items[0].current_attempt_id).toBeTruthy();
  });

  it('keeps processing other queued items when one item fails', async () => {
    fake.failNames.add('基础信息2');
    const task = service.createTask({ name: '部分失败测试', rows: rows(3), source_type: 'paste' });
    service.runTask(task.id);

    const completed = await waitForTask(service, task.id);
    expect(completed.status).toBe('partial_failed');
    expect(completed.success_count).toBe(2);
    expect(completed.failed_count).toBe(1);
  });

  it('keeps successful image when a regeneration attempt fails', async () => {
    const task = service.createTask({ name: '重跑测试', rows: rows(1), source_type: 'paste' });
    service.runTask(task.id);
    const first = await waitForTask(service, task.id);
    const item = first.items[0];
    expect(item.current_attempt_id).toBeTruthy();
    fake.shouldFail = true;

    service.regenerate(task.id, item.id);
    const after = await waitForTask(service, task.id);
    const nextItem = after.items[0];
    expect(nextItem.current_attempt_id).toBe(item.current_attempt_id);
    expect(nextItem.attempts).toHaveLength(2);
    expect(nextItem.attempts[0].status).toBe('failed');
  });

  it('marks interrupted startup attempts as failed', async () => {
    const task = service.createTask({ name: '启动恢复测试', rows: rows(1), source_type: 'paste' });
    const item = service.getTask(task.id).items[0];
    const now = new Date().toISOString();
    db.connection.prepare("UPDATE tasks SET status = 'running', updated_at = ? WHERE id = ?").run(now, task.id);
    db.connection.prepare("UPDATE task_items SET status = 'running', updated_at = ? WHERE id = ?").run(now, item.id);
    db.connection.prepare(`
      INSERT INTO generation_attempts (id, task_id, item_id, attempt_no, status, created_at, updated_at)
      VALUES ('stale-attempt', ?, ?, 1, 'running', ?, ?)
    `).run(task.id, item.id, now, now);

    await service.onModuleInit();
    const recovered = service.getTask(task.id);
    expect(recovered.status).toBe('failed');
    expect(recovered.items[0].status).toBe('failed');
    expect(recovered.items[0].attempts[0].status).toBe('failed');
    expect(recovered.items[0].error).toContain('本地服务重启');
  });

  it('recovers interrupted startup attempts from Dify logs when available', async () => {
    const task = service.createTask({ name: '启动回填测试', rows: rows(1), source_type: 'paste' });
    const item = service.getTask(task.id).items[0];
    const now = new Date().toISOString();
    fake.recoveries.set(item.image_name, workflowResult('recovered-run'));
    db.connection.prepare("UPDATE tasks SET status = 'running', updated_at = ? WHERE id = ?").run(now, task.id);
    db.connection.prepare("UPDATE task_items SET status = 'running', updated_at = ? WHERE id = ?").run(now, item.id);
    db.connection.prepare(`
      INSERT INTO generation_attempts (id, task_id, item_id, attempt_no, status, created_at, updated_at)
      VALUES ('recoverable-attempt', ?, ?, 1, 'running', ?, ?)
    `).run(task.id, item.id, now, now);

    await service.onModuleInit();
    const recovered = service.getTask(task.id);
    expect(recovered.status).toBe('succeeded');
    expect(recovered.items[0].current_attempt_id).toBe('recoverable-attempt');
    expect(recovered.items[0].attempts[0].dify_run_id).toBe('recovered-run');
    expect(recovered.items[0].attempts[0].image_url).toBe('/api/images/recoverable-attempt');
  });

  it('keeps existing success when startup recovery fails an interrupted regeneration', async () => {
    const task = service.createTask({ name: '重跑恢复测试', rows: rows(1), source_type: 'paste' });
    service.runTask(task.id);
    const succeeded = await waitForTask(service, task.id);
    const item = succeeded.items[0];
    const now = new Date().toISOString();
    db.connection.prepare("UPDATE tasks SET status = 'running', updated_at = ? WHERE id = ?").run(now, task.id);
    db.connection.prepare("UPDATE task_items SET status = 'running', updated_at = ? WHERE id = ?").run(now, item.id);
    db.connection.prepare(`
      INSERT INTO generation_attempts (id, task_id, item_id, attempt_no, status, created_at, updated_at)
      VALUES ('stale-regeneration', ?, ?, 2, 'running', ?, ?)
    `).run(task.id, item.id, now, now);

    await service.onModuleInit();
    const recovered = service.getTask(task.id);
    expect(recovered.status).toBe('succeeded');
    expect(recovered.items[0].status).toBe('succeeded');
    expect(recovered.items[0].current_attempt_id).toBe(item.current_attempt_id);
    expect(recovered.items[0].attempts[0].status).toBe('failed');
  });
});

function workflowResult(runId: string): WorkflowResult {
  return {
    runId,
    sourceImageUrl: `https://example.com/${runId}.png`,
    imageMime: 'image/png',
    imageBase64: PNG_1X1,
    rawResponse: { id: runId, outputs: { result: 'ok' } },
  };
}

function rows(count: number): RowInput[] {
  return Array.from({ length: count }, (_, index) => ({
    image_name: `基础信息${index + 1}`,
    item_description: '黑金法袍',
    visual_requirements: '居中展示',
    copywriting: '这是一段设定',
  }));
}

async function waitForTask(service: TaskService, taskId: string) {
  for (let i = 0; i < 60; i += 1) {
    const task = service.getTask(taskId);
    if (task.status !== 'running') return task;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('task timeout');
}
