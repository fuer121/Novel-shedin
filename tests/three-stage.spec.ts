import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../server/database.service.js';
import { TaskService } from '../server/tasks/task.service.js';
import type { RowInput } from '../server/tasks/task.types.js';

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';

class FakePipeline {
  standardCalls = 0;
  dimensionCalls = 0;
  composeCalls = 0;
  failCompose = false;
  dimensionInputs: RowInput[] = [];

  async generateStandard() {
    this.standardCalls += 1;
    return {
      runId: `standard-${this.standardCalls}`,
      sourceImageUrl: 'https://example.com/standard.png',
      publicImageUrl: 'https://assets.example.com/standard.png',
      imageMime: 'image/png',
      imageBase64: PNG_1X1,
      visualAnchor: { subject_count: 1, immutable: ['轮廓', '材质'] },
      rawResponse: { data: { outputs: { standard_image: 'https://example.com/standard.png' } } },
    };
  }

  async generateDimension(input: RowInput) {
    this.dimensionCalls += 1;
    this.dimensionInputs.push(input);
    return {
      runId: `dimension-${this.dimensionCalls}`,
      sourceImageUrl: 'https://example.com/dimension.png',
      imageMime: 'image/png',
      imageBase64: PNG_1X1,
      pageTitle: '基础信息',
      body: '整理后的正文',
      rawResponse: { data: { outputs: { dimension_image: 'https://example.com/dimension.png' } } },
    };
  }

  async compose() {
    this.composeCalls += 1;
    if (this.failCompose) throw new Error('compose failed');
    return {
      sourceImageUrl: 'https://assets.example.com/final.png',
      imageMime: 'image/png',
      imageBase64: PNG_1X1,
      rawResponse: { image_url: 'https://assets.example.com/final.png' },
    };
  }
}

describe('three-stage task workflow', () => {
  let tmpDir: string;
  let db: DatabaseService;
  let pipeline: FakePipeline;
  let service: TaskService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jianlai-three-stage-'));
    process.env.DB_PATH = path.join(tmpDir, 'app.sqlite');
    process.env.BATCH_CONCURRENCY = '2';
    db = new DatabaseService();
    db.onModuleInit();
    pipeline = new FakePipeline();
    service = new TaskService(db, pipeline as never);
  });

  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  it('creates a v2 task and generates a reviewable standard image', async () => {
    const task = service.createTask({
      name: '山水印多维度',
      item_name: '山水印',
      standard_description: '一组山印与水印组成的成对法宝',
      rows: [row()],
      source_type: 'file',
    });

    expect(task.workflow_version).toBe('v2');
    expect(task.phase).toBe('standard_pending');
    service.generateStandard(task.id);

    const reviewed = await waitForPhase(service, task.id, 'standard_review');
    expect(reviewed.standard_versions).toHaveLength(1);
    expect(reviewed.standard_versions[0].image_url).toContain('/api/standard-images/');
    expect(reviewed.standard_versions[0].visual_anchor).toEqual({ subject_count: 1, immutable: ['轮廓', '材质'] });
  });

  it('blocks dimensions until a standard version is confirmed', () => {
    const task = createV2Task(service);
    expect(() => service.runTask(task.id)).toThrow('请先确认标准形象');
    expect(() => service.regenerate(task.id, task.items[0].id)).toThrow('请先确认标准形象');
  });

  it('creates a standard-only task and runs dimensions only after a later import', async () => {
    const task = service.createTask({
      name: '分阶段任务',
      item_name: '主体',
      standard_description: '一件黑金色宽袍大袖法袍',
      rows: [],
      source_type: 'file',
    });
    expect(task.total_count).toBe(0);
    expect(task.items).toHaveLength(0);

    service.generateStandard(task.id);
    const reviewed = await waitForPhase(service, task.id, 'standard_review');
    const confirmed = service.confirmStandard(task.id, reviewed.standard_versions[0].id);
    expect(confirmed.active_standard_version_id).toBe(reviewed.standard_versions[0].id);
    expect(confirmed.status).toBe('draft');
    expect(pipeline.dimensionCalls).toBe(0);

    service.setDimensionsAndRun(task.id, { source_type: 'file', rows: [row('正面'), row('背面')] });
    const completed = await waitForPhase(service, task.id, 'complete');
    expect(completed.total_count).toBe(2);
    expect(completed.success_count).toBe(2);
    expect(pipeline.dimensionCalls).toBe(2);
  });

  it('appends another dimension batch without removing completed results', async () => {
    const task = service.createTask({
      name: '连续追加维度',
      item_name: '主体',
      standard_description: '一件黑金色宽袍大袖法袍',
      rows: [],
      source_type: 'file',
    });
    service.generateStandard(task.id);
    const reviewed = await waitForPhase(service, task.id, 'standard_review');
    service.confirmStandard(task.id, reviewed.standard_versions[0].id);

    service.setDimensionsAndRun(task.id, { source_type: 'file', rows: [row('正面')] });
    const firstBatch = await waitForPhase(service, task.id, 'complete');
    const firstItemId = firstBatch.items[0].id;
    const firstImageUrl = firstBatch.items[0].image_url;

    service.setDimensionsAndRun(task.id, { source_type: 'manual', rows: [row('背面')] });
    const secondBatch = await waitForPhase(service, task.id, 'complete');

    expect(secondBatch.items.map((item) => item.image_name)).toEqual(['正面', '背面']);
    expect(secondBatch.items[0].id).toBe(firstItemId);
    expect(secondBatch.items[0].image_url).toBe(firstImageUrl);
    expect(secondBatch.success_count).toBe(2);
    expect(secondBatch.source_type).toBe('mixed');
    expect(pipeline.dimensionCalls).toBe(2);
  });

  it('updates a dimension description before regenerating and keeps its previous image', async () => {
    const task = createV2Task(service);
    service.generateStandard(task.id);
    let detail = await waitForPhase(service, task.id, 'standard_review');
    service.confirmStandardAndRun(task.id, detail.standard_versions[0].id);
    detail = await waitForPhase(service, task.id, 'complete');
    const item = detail.items[0];
    const previousAttemptId = item.current_attempt_id;
    const edited = {
      image_name: '侧面细节',
      item_description: '展示更新后的侧面结构',
      visual_requirements: '侧面视角，主体完整',
      copywriting: '山水流转，印成天地',
    };

    const running = service.regenerate(task.id, item.id, undefined, edited);
    expect(running.items[0].current_attempt_id).toBe(previousAttemptId);
    detail = await waitForPhase(service, task.id, 'complete');

    expect(detail.items[0].image_name).toBe(edited.image_name);
    expect(detail.items[0].item_description).toBe(edited.item_description);
    expect(detail.items[0].current_attempt_id).not.toBe(previousAttemptId);
    expect(pipeline.dimensionInputs.at(-1)).toMatchObject(edited);
  });

  it('does not enqueue two standard versions at the same time', () => {
    const task = createV2Task(service);
    service.generateStandard(task.id);
    expect(() => service.generateStandard(task.id)).toThrow('标准形象正在生成');
  });

  it('confirms the standard and generates all dimensions with final images', async () => {
    const task = createV2Task(service, [row('正面'), row('背面')]);
    service.generateStandard(task.id);
    const reviewed = await waitForPhase(service, task.id, 'standard_review');
    service.confirmStandardAndRun(task.id, reviewed.standard_versions[0].id);

    const completed = await waitForPhase(service, task.id, 'complete');
    expect(completed.success_count).toBe(2);
    expect(completed.items.every((item) => item.illustration_url && item.image_url)).toBe(true);
    expect(pipeline.dimensionCalls).toBe(2);
    expect(pipeline.composeCalls).toBe(2);
  });

  it('recomposes a saved illustration without calling the dimension workflow again', async () => {
    const task = createV2Task(service);
    service.generateStandard(task.id);
    const reviewed = await waitForPhase(service, task.id, 'standard_review');
    pipeline.failCompose = true;
    service.confirmStandardAndRun(task.id, reviewed.standard_versions[0].id);
    const failed = await waitForSettled(service, task.id);
    expect(failed.items[0].illustration_url).toBeTruthy();
    expect(failed.items[0].image_url).toBeNull();

    pipeline.failCompose = false;
    service.recompose(task.id, failed.items[0].id);
    const completed = await waitForPhase(service, task.id, 'complete');
    expect(completed.items[0].image_url).toBeTruthy();
    expect(pipeline.dimensionCalls).toBe(1);
    expect(pipeline.composeCalls).toBe(2);
  });

  it('keeps old attempts stale when a new standard version is confirmed', async () => {
    const task = createV2Task(service);
    service.generateStandard(task.id);
    let detail = await waitForPhase(service, task.id, 'standard_review');
    service.confirmStandardAndRun(task.id, detail.standard_versions[0].id);
    detail = await waitForPhase(service, task.id, 'complete');
    const firstAttemptId = detail.items[0].current_attempt_id;

    service.generateStandard(task.id);
    detail = await waitForPhase(service, task.id, 'standard_review');
    service.confirmStandardAndRun(task.id, detail.standard_versions[0].id);
    detail = await waitForPhase(service, task.id, 'complete');

    const oldAttempt = detail.items[0].attempts.find((attempt) => attempt.id === firstAttemptId);
    expect(detail.items[0].current_attempt_id).not.toBe(firstAttemptId);
    expect(oldAttempt?.stale).toBe(true);
  });

  it('marks an interrupted standard generation as failed and allows retry', async () => {
    const task = createV2Task(service);
    const now = new Date().toISOString();
    db.connection.prepare(`
      INSERT INTO standard_versions (id, task_id, version_no, status, created_at, updated_at)
      VALUES ('interrupted-standard', ?, 1, 'running', ?, ?)
    `).run(task.id, now, now);
    db.connection.prepare("UPDATE tasks SET status = 'running', phase = 'standard_generating' WHERE id = ?").run(task.id);

    await service.onModuleInit();
    const recovered = service.getTask(task.id);
    expect(recovered.phase).toBe('standard_pending');
    expect(recovered.standard_versions[0].status).toBe('failed');
  });

  it('resumes composition after restart when the dimension image is already saved', async () => {
    const task = createV2Task(service);
    const item = task.items[0];
    const now = new Date().toISOString();
    db.connection.prepare(`
      INSERT INTO standard_versions (id, task_id, version_no, status, public_image_url, image_mime, image_base64, visual_anchor_json, created_at, updated_at)
      VALUES ('confirmed-standard', ?, 1, 'confirmed', 'https://assets.example.com/standard.png', 'image/png', ?, '{}', ?, ?)
    `).run(task.id, PNG_1X1, now, now);
    db.connection.prepare("UPDATE tasks SET active_standard_version_id = 'confirmed-standard', status = 'running', phase = 'dimension_generating' WHERE id = ?").run(task.id);
    db.connection.prepare("UPDATE task_items SET status = 'running' WHERE id = ?").run(item.id);
    db.connection.prepare(`
      INSERT INTO generation_attempts (
        id, task_id, item_id, attempt_no, status, standard_version_id,
        illustration_mime, illustration_base64, page_title, body_text, compose_status, created_at, updated_at
      ) VALUES ('interrupted-compose', ?, ?, 1, 'running', 'confirmed-standard', 'image/png', ?, '基础信息', '正文', 'running', ?, ?)
    `).run(task.id, item.id, PNG_1X1, now, now);

    await service.onModuleInit();
    const completed = await waitForPhase(service, task.id, 'complete');
    expect(completed.items[0].current_attempt_id).toBe('interrupted-compose');
    expect(pipeline.dimensionCalls).toBe(0);
    expect(pipeline.composeCalls).toBe(1);
  });
});

function createV2Task(service: TaskService, rows = [row()]) {
  return service.createTask({
    name: '三阶段任务',
    item_name: '山水印',
    standard_description: '成对的山水印章法宝',
    rows,
    source_type: 'file',
  });
}

function row(name = '基础信息'): RowInput {
  return {
    image_name: name,
    item_description: '展示山水印的当前维度',
    visual_requirements: '主体完整，保持标准形象',
    copywriting: '山水相济，镇守一方',
  };
}

async function waitForPhase(service: TaskService, taskId: string, phase: string) {
  for (let index = 0; index < 100; index += 1) {
    const task = service.getTask(taskId);
    if (task.phase === phase) return task;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`task did not reach phase ${phase}`);
}

async function waitForSettled(service: TaskService, taskId: string) {
  for (let index = 0; index < 100; index += 1) {
    const task = service.getTask(taskId);
    if (task.status !== 'running') return task;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('task did not settle');
}
