import { Injectable } from '@nestjs/common';
import type { RowInput } from '../tasks/task.types.js';
import { extractDifyImage } from '../utils/dify-output.js';

export type WorkflowResult = {
  runId: string | null;
  sourceImageUrl: string;
  imageMime: string;
  imageBase64: string;
  rawResponse: unknown;
};

@Injectable()
export class DifyService {
  async runWorkflow(input: RowInput): Promise<WorkflowResult> {
    if (isMockMode()) return mockWorkflowResult(input);
    const rawResponse = await this.postWorkflow(input);
    const extracted = extractDifyImage(rawResponse);
    const downloaded = await this.downloadImage(extracted.imageUrl);
    return {
      runId: extracted.runId,
      sourceImageUrl: extracted.imageUrl,
      imageMime: downloaded.mime,
      imageBase64: downloaded.base64,
      rawResponse,
    };
  }

  async recoverWorkflowResult(input: RowInput, attemptCreatedAt: string): Promise<WorkflowResult | null> {
    if (isMockMode()) return null;
    const baseUrl = normalizeBaseUrl(process.env.DIFY_BASE_URL || 'http://dify.qmniu.com/v1');
    const apiKey = String(process.env.DIFY_API_KEY || '').trim();
    if (!apiKey) return null;

    const minCreatedAt = Math.floor(new Date(attemptCreatedAt).getTime() / 1000) - 60;
    const logs = await this.getWorkflowLogs(baseUrl, apiKey);
    for (const log of logs) {
      if (!isRecord(log)) continue;
      const run = isRecord(log.workflow_run) ? log.workflow_run : null;
      const runId = stringOrNull(run?.id);
      const status = stringOrNull(run?.status);
      const createdAt = typeof run?.created_at === 'number' ? run.created_at : Number(run?.created_at || 0);
      if (!runId || status !== 'succeeded' || createdAt < minCreatedAt) continue;

      const rawResponse = await this.getWorkflowRun(baseUrl, apiKey, runId);
      if (!rowsMatch(input, parseInputs(rawResponse))) continue;
      const extracted = extractDifyImage(rawResponse);
      const downloaded = await this.downloadImage(extracted.imageUrl);
      return {
        runId,
        sourceImageUrl: extracted.imageUrl,
        imageMime: downloaded.mime,
        imageBase64: downloaded.base64,
        rawResponse,
      };
    }
    return null;
  }

  private async postWorkflow(input: RowInput): Promise<unknown> {
    const baseUrl = normalizeBaseUrl(process.env.DIFY_BASE_URL || 'http://dify.qmniu.com/v1');
    const apiKey = String(process.env.DIFY_API_KEY || '').trim();
    if (!apiKey) throw new Error('未配置 DIFY_API_KEY');

    const response = await fetch(`${baseUrl}/workflows/run`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        inputs: input,
        response_mode: 'blocking',
        user: 'jianlai-dify-task-admin',
      }),
      signal: AbortSignal.timeout(10 * 60 * 1000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Dify 调用失败：HTTP ${response.status} ${text.slice(0, 1200)}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Dify 返回非 JSON：${text.slice(0, 1200)}`);
    }
  }

  private async getWorkflowLogs(baseUrl: string, apiKey: string): Promise<unknown[]> {
    const response = await fetch(`${baseUrl}/workflows/logs?page=1&limit=50`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(30000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Dify 日志查询失败：HTTP ${response.status} ${text.slice(0, 1200)}`);
    const parsed = parseJson(text, 'Dify 日志返回非 JSON');
    return isRecord(parsed) && Array.isArray(parsed.data) ? parsed.data : [];
  }

  private async getWorkflowRun(baseUrl: string, apiKey: string, runId: string): Promise<unknown> {
    const response = await fetch(`${baseUrl}/workflows/run/${runId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(30000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Dify 运行详情查询失败：HTTP ${response.status} ${text.slice(0, 1200)}`);
    return parseJson(text, 'Dify 运行详情返回非 JSON');
  }

  private async downloadImage(url: string): Promise<{ mime: string; base64: string }> {
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`图片下载失败：HTTP ${response.status}`);
    const mime = response.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
    if (!mime.startsWith('image/')) throw new Error(`图片地址返回的不是图片：${mime}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    return { mime, base64: buffer.toString('base64') };
  }
}

function normalizeBaseUrl(value: string): string {
  const url = value.trim().replace(/\/+$/, '');
  return url.endsWith('/v1') ? url : `${url}/v1`;
}

function isMockMode(): boolean {
  return ['1', 'true', 'yes'].includes(String(process.env.DIFY_MOCK || '').toLowerCase());
}

function parseJson(text: string, message: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${message}：${text.slice(0, 1200)}`);
  }
}

function parseInputs(raw: unknown): Partial<RowInput> | null {
  if (!isRecord(raw)) return null;
  const value = raw.inputs;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return isRecord(parsed) ? toRowInputPartial(parsed) : null;
    } catch {
      return null;
    }
  }
  return isRecord(value) ? toRowInputPartial(value) : null;
}

function rowsMatch(expected: RowInput, actual: Partial<RowInput> | null): boolean {
  if (!actual) return false;
  return (['image_name', 'item_description', 'visual_requirements', 'copywriting'] as const).every((key) => String(actual[key] || '') === expected[key]);
}

function toRowInputPartial(value: Record<string, unknown>): Partial<RowInput> {
  return {
    image_name: typeof value.image_name === 'string' ? value.image_name : undefined,
    item_description: typeof value.item_description === 'string' ? value.item_description : undefined,
    visual_requirements: typeof value.visual_requirements === 'string' ? value.visual_requirements : undefined,
    copywriting: typeof value.copywriting === 'string' ? value.copywriting : undefined,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function mockWorkflowResult(input: RowInput): WorkflowResult {
  const title = escapeXml(input.image_name || '设定集物品');
  const subject = escapeXml(input.item_description || '物品设定');
  const note = escapeXml(input.visual_requirements || '居中展示');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="1280" viewBox="0 0 960 1280">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#edf4f0"/>
      <stop offset="52%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#dfeae4"/>
    </linearGradient>
    <linearGradient id="ink" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1f3f37"/>
      <stop offset="100%" stop-color="#5f786d"/>
    </linearGradient>
  </defs>
  <rect width="960" height="1280" fill="url(#bg)"/>
  <rect x="68" y="68" width="824" height="1144" rx="28" fill="rgba(255,255,255,0.62)" stroke="#b7c9c0" stroke-width="2"/>
  <circle cx="480" cy="462" r="226" fill="#d7e7df" opacity="0.78"/>
  <path d="M310 684c72-216 120-330 170-330 52 0 102 114 170 330-116 54-228 54-340 0Z" fill="url(#ink)" opacity="0.9"/>
  <path d="M270 730c126 84 294 84 420 0" fill="none" stroke="#c4a75e" stroke-width="16" stroke-linecap="round" opacity="0.82"/>
  <text x="480" y="910" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="54" font-weight="700" fill="#1f302b">${title}</text>
  <text x="480" y="982" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="24" fill="#52665d">${subject.slice(0, 34)}</text>
  <text x="480" y="1030" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="22" fill="#6b7c74">${note.slice(0, 38)}</text>
  <text x="480" y="1144" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, monospace" font-size="18" fill="#819189">DIFY_MOCK PREVIEW</text>
</svg>`;
  const sourceImageUrl = `mock://jianlai/${encodeURIComponent(input.image_name || 'image')}.svg`;
  return {
    runId: `mock-${Date.now()}`,
    sourceImageUrl,
    imageMime: 'image/svg+xml',
    imageBase64: Buffer.from(svg).toString('base64'),
    rawResponse: {
      workflow_run_id: `mock-${Date.now()}`,
      data: { outputs: { result: `![${input.image_name}](${sourceImageUrl})` } },
    },
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
