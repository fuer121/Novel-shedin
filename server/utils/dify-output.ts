export type ExtractedDifyImage = {
  imageUrl: string;
  runId: string | null;
};

const MARKDOWN_IMAGE_RE = /!\[[^\]]*]\((https?:\/\/[^)\s]+)\)/i;
const URL_RE = /(https?:\/\/[^\s"'<>),]+)(?:[),.。]?)/i;

export function extractDifyImage(raw: unknown): ExtractedDifyImage {
  const runId = extractRunId(raw);
  const candidates = collectOutputStrings(raw);
  for (const text of candidates) {
    const markdown = text.match(MARKDOWN_IMAGE_RE)?.[1];
    if (markdown) return { imageUrl: markdown, runId };
  }
  for (const text of candidates) {
    const url = text.match(URL_RE)?.[1];
    if (url) return { imageUrl: url, runId };
  }
  throw new Error('Dify 输出中没有可解析的图片地址');
}

export function extractStandardOutput(raw: unknown): ExtractedDifyImage & { visualAnchor: Record<string, unknown> } {
  const outputs = getOutputs(raw);
  const image = extractImageFromValue(outputs?.standard_image) || extractDifyImage(raw).imageUrl;
  const visualAnchor = parseRecord(outputs?.visual_anchor);
  if (!visualAnchor) throw new Error('Dify 标准图输出中缺少可解析的 visual_anchor');
  return { runId: extractRunId(raw), imageUrl: image, visualAnchor };
}

export function extractDimensionOutput(raw: unknown): ExtractedDifyImage & { pageTitle: string; body: string } {
  const outputs = getOutputs(raw);
  const image = extractImageFromValue(outputs?.dimension_image) || extractDifyImage(raw).imageUrl;
  const pageTitle = stringOrNull(outputs?.page_title);
  const body = stringOrNull(outputs?.body);
  if (!pageTitle || !body) throw new Error('Dify 维度图输出中缺少标题或正文');
  return { runId: extractRunId(raw), imageUrl: image, pageTitle, body };
}

function extractRunId(raw: unknown): string | null {
  if (!isRecord(raw)) return null;
  return stringOrNull(raw.workflow_run_id) || stringOrNull(raw.task_id) || (isRecord(raw.data) ? stringOrNull(raw.data.id) : null);
}

function collectOutputStrings(raw: unknown): string[] {
  const result: string[] = [];
  const roots: unknown[] = [];
  if (isRecord(raw) && isRecord(raw.data) && isRecord(raw.data.outputs)) roots.push(raw.data.outputs);
  if (isRecord(raw) && isRecord(raw.outputs)) roots.push(raw.outputs);
  roots.push(raw);
  for (const root of roots) collectStrings(root, result, new Set());
  return [...new Set(result.map((value) => value.trim()).filter(Boolean))];
}

function getOutputs(raw: unknown): Record<string, unknown> | null {
  if (!isRecord(raw)) return null;
  if (isRecord(raw.data) && isRecord(raw.data.outputs)) return raw.data.outputs;
  return isRecord(raw.outputs) ? raw.outputs : null;
}

function extractImageFromValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.match(MARKDOWN_IMAGE_RE)?.[1] || value.match(URL_RE)?.[1] || null;
}

function parseRecord(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) return value;
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const parsed = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function collectStrings(value: unknown, result: string[], seen: Set<unknown>): void {
  if (typeof value === 'string') {
    result.push(value);
    return;
  }
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, result, seen);
    return;
  }
  for (const item of Object.values(value)) collectStrings(item, result, seen);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
