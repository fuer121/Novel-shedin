import { Injectable } from '@nestjs/common';
import type { RowInput } from '../tasks/task.types.js';
import { extractDifyImage, extractDimensionOutput, extractStandardOutput } from '../utils/dify-output.js';

export type WorkflowResult = {
  runId: string | null;
  sourceImageUrl: string;
  imageMime: string;
  imageBase64: string;
  rawResponse: unknown;
};

export type StandardWorkflowResult = WorkflowResult & {
  publicImageUrl: string;
  visualAnchor: Record<string, unknown>;
};

export type DimensionWorkflowResult = WorkflowResult & {
  pageTitle: string;
  body: string;
};

export type ComposeResult = Omit<WorkflowResult, 'runId'>;

@Injectable()
export class DifyService {
  getCapabilities(): { three_stage_ready: boolean; mock_mode: boolean; missing: string[] } {
    const mockMode = isMockMode();
    if (mockMode) return { three_stage_ready: true, mock_mode: true, missing: [] };
    const required = ['DIFY_STANDARD_API_KEY', 'DIFY_DIMENSION_API_KEY', 'COMPOSE_SERVICE_URL', 'COMPOSE_ASSET_UPLOAD_URL', 'COMPOSE_SERVICE_TOKEN'] as const;
    const missing = required.filter((name) => !String(process.env[name] || '').trim());
    return { three_stage_ready: missing.length === 0, mock_mode: false, missing };
  }

  async generateStandard(input: { item_name: string; standard_description: string }): Promise<StandardWorkflowResult> {
    if (isMockMode()) return mockStandardResult(input);
    const rawResponse = await this.postNamedWorkflow(
      process.env.DIFY_STANDARD_BASE_URL || process.env.DIFY_BASE_URL,
      process.env.DIFY_STANDARD_API_KEY,
      input,
      'DIFY_STANDARD_API_KEY',
    );
    const extracted = extractStandardOutput(rawResponse);
    const downloaded = await this.downloadImage(extracted.imageUrl);
    const publicImageUrl = await this.uploadStandardAsset(downloaded.base64, downloaded.mime, input.item_name, extracted.imageUrl);
    return {
      runId: extracted.runId,
      sourceImageUrl: extracted.imageUrl,
      publicImageUrl,
      imageMime: downloaded.mime,
      imageBase64: downloaded.base64,
      visualAnchor: extracted.visualAnchor,
      rawResponse,
    };
  }

  async generateDimension(input: RowInput & { standard_image_url: string; visual_anchor: Record<string, unknown> | null }): Promise<DimensionWorkflowResult> {
    if (isMockMode()) return mockDimensionResult(input);
    const rawResponse = await this.postNamedWorkflow(
      process.env.DIFY_DIMENSION_BASE_URL || process.env.DIFY_BASE_URL,
      process.env.DIFY_DIMENSION_API_KEY,
      { ...input, visual_anchor: JSON.stringify(input.visual_anchor || {}) },
      'DIFY_DIMENSION_API_KEY',
    );
    const extracted = extractDimensionOutput(rawResponse);
    const downloaded = await this.downloadImage(extracted.imageUrl);
    return {
      runId: extracted.runId,
      sourceImageUrl: extracted.imageUrl,
      imageMime: downloaded.mime,
      imageBase64: downloaded.base64,
      pageTitle: extracted.pageTitle,
      body: extracted.body,
      rawResponse,
    };
  }

  async compose(input: { illustrationBase64: string; illustrationMime: string; targetName: string; pageTitle: string; body: string }): Promise<ComposeResult> {
    if (isMockMode()) return mockComposeResult(input);
    const url = String(process.env.COMPOSE_SERVICE_URL || '').trim();
    if (!url) throw new Error('未配置 COMPOSE_SERVICE_URL');
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        accept: 'application/json',
        ...serviceAuthorization(),
      },
      body: JSON.stringify({
        illustration_b64: input.illustrationBase64,
        illustration_mime: input.illustrationMime,
        target_name: input.targetName,
        page_title: input.pageTitle,
        copywriting: input.body,
        template_mode: 'full_page_text_overlay',
        illustration_mode: 'upper_panel',
        illustration_width: 728,
        illustration_height: 645,
        safe_area: { left: 60, top: 30, right: 708, bottom: 610 },
        background_template_url: process.env.BACKGROUND_TEMPLATE_URL || undefined,
        border_template_url: 'none',
        response_format: 'url',
      }),
      signal: AbortSignal.timeout(7 * 60 * 1000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`合成服务调用失败：HTTP ${response.status} ${text.slice(0, 1200)}`);
    const rawResponse = parseJson(text, '合成服务返回非 JSON');
    const imageUrl = findImageUrl(rawResponse);
    if (!imageUrl) throw new Error('合成服务未返回图片地址');
    const downloaded = await this.downloadImage(imageUrl);
    return { sourceImageUrl: imageUrl, imageMime: downloaded.mime, imageBase64: downloaded.base64, rawResponse };
  }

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

  private async postNamedWorkflow(baseUrlValue: string | undefined, apiKeyValue: string | undefined, input: Record<string, unknown>, keyName: string): Promise<unknown> {
    const baseUrl = normalizeBaseUrl(baseUrlValue || 'http://dify.qmniu.com/v1');
    const apiKey = String(apiKeyValue || '').trim();
    if (!apiKey) throw new Error(`未配置 ${keyName}`);
    const response = await fetch(`${baseUrl}/workflows/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputs: input, response_mode: 'blocking', user: 'jianlai-dify-task-admin' }),
      signal: AbortSignal.timeout(10 * 60 * 1000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Dify 调用失败：HTTP ${response.status} ${text.slice(0, 1200)}`);
    const parsed = parseJson(text, 'Dify 返回非 JSON');
    if (isRecord(parsed) && isRecord(parsed.data) && stringOrNull(parsed.data.status) === 'failed') {
      throw new Error(`Dify 工作流执行失败：${stringOrNull(parsed.data.error) || '未知错误'}`);
    }
    return parsed;
  }

  private async uploadStandardAsset(base64: string, mime: string, targetName: string, fallbackUrl: string): Promise<string> {
    const url = String(process.env.COMPOSE_ASSET_UPLOAD_URL || '').trim();
    if (!url) return fallbackUrl;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', accept: 'application/json', ...serviceAuthorization() },
      body: JSON.stringify({ image_b64: base64, image_mime: mime, target_name: targetName, asset_type: 'standard' }),
      signal: AbortSignal.timeout(120000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`标准图上传失败：HTTP ${response.status} ${text.slice(0, 1200)}`);
    const parsed = parseJson(text, '标准图上传服务返回非 JSON');
    const imageUrl = findImageUrl(parsed);
    if (!imageUrl) throw new Error('标准图上传服务未返回公网图片地址');
    return imageUrl;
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

function serviceAuthorization(): Record<string, string> {
  const token = String(process.env.COMPOSE_SERVICE_TOKEN || '').trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function findImageUrl(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const nested = isRecord(value.data) ? value.data : null;
  return stringOrNull(value.image_url) || stringOrNull(value.url) || stringOrNull(nested?.image_url) || stringOrNull(nested?.url);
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
  const title = escapeXml(input.image_name || '设定集主体');
  const subject = escapeXml(input.item_description || '主体设定');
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

function mockStandardResult(input: { item_name: string; standard_description: string }): StandardWorkflowResult {
  const svg = mockSvg(input.item_name, input.standard_description, '标准形象', 1024, 1024);
  const id = `mock-standard-${Date.now()}`;
  return {
    runId: id,
    sourceImageUrl: `https://mock.local/${id}.svg`,
    publicImageUrl: `https://mock.local/${id}.svg`,
    imageMime: 'image/svg+xml',
    imageBase64: Buffer.from(svg).toString('base64'),
    visualAnchor: { subject_count: 1, silhouette: input.item_name, immutable: ['主体数量', '轮廓', '材质', '主色'] },
    rawResponse: { workflow_run_id: id, data: { outputs: { standard_image: `https://mock.local/${id}.svg`, visual_anchor: '{}' } } },
  };
}

function mockDimensionResult(input: RowInput & { standard_image_url: string }): DimensionWorkflowResult {
  const svg = mockSvg(input.image_name, input.item_description, '维度原图', 768, 640);
  const id = `mock-dimension-${Date.now()}`;
  return {
    runId: id,
    sourceImageUrl: `https://mock.local/${id}.svg`,
    imageMime: 'image/svg+xml',
    imageBase64: Buffer.from(svg).toString('base64'),
    pageTitle: input.image_name,
    body: input.copywriting,
    rawResponse: { workflow_run_id: id, data: { outputs: { dimension_image: `https://mock.local/${id}.svg`, page_title: input.image_name, body: input.copywriting } } },
  };
}

function mockComposeResult(input: { targetName: string; body: string }): ComposeResult {
  const svg = mockSvg(input.targetName, input.body, '最终图鉴', 768, 1024);
  const id = `mock-compose-${Date.now()}`;
  return {
    sourceImageUrl: `https://mock.local/${id}.svg`,
    imageMime: 'image/svg+xml',
    imageBase64: Buffer.from(svg).toString('base64'),
    rawResponse: { image_url: `https://mock.local/${id}.svg` },
  };
}

function mockSvg(title: string, body: string, label: string, width: number, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#f5f7f4"/>
  <rect x="36" y="36" width="${width - 72}" height="${height - 72}" fill="#e5eee9" stroke="#9caf9f"/>
  <circle cx="${width / 2}" cy="${Math.round(height * 0.4)}" r="${Math.round(Math.min(width, height) * 0.2)}" fill="#294b42"/>
  <text x="${width / 2}" y="${Math.round(height * 0.75)}" text-anchor="middle" font-family="sans-serif" font-size="36" fill="#20352f">${escapeXml(title)}</text>
  <text x="${width / 2}" y="${Math.round(height * 0.82)}" text-anchor="middle" font-family="sans-serif" font-size="20" fill="#5f726a">${escapeXml(body).slice(0, 36)}</text>
  <text x="${width / 2}" y="${height - 40}" text-anchor="middle" font-family="monospace" font-size="16" fill="#7d8b85">${label} / DIFY_MOCK</text>
</svg>`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
