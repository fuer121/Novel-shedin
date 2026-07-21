import * as XLSX from 'xlsx';
import type { ImportPreview, RowInput } from '../tasks/task.types.js';

const HEADER_ALIASES: Record<keyof RowInput, string[]> = {
  image_name: ['image_name', '图片名称'],
  item_description: ['item_description', '主体描述', '物品描述'],
  visual_requirements: ['visual_requirements', '画面要求'],
  copywriting: ['copywriting', '文案'],
};

const REQUIRED_FIELDS: Array<keyof RowInput> = ['image_name', 'item_description', 'copywriting'];
const EMPTY_HEADERS: Record<keyof RowInput, string> = {
  image_name: '',
  item_description: '',
  visual_requirements: '',
  copywriting: '',
};

export function parseImportBuffer(buffer: Buffer, filename = 'upload.xlsx'): ImportPreview {
  if (/\.csv$/i.test(filename)) return parseCsvBuffer(buffer);
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return { headers: EMPTY_HEADERS, rows: [], errors: ['文件中没有可读取的工作表'], warnings: [] };
  const matrix = XLSX.utils.sheet_to_json<Array<string | number | null>>(workbook.Sheets[sheetName], {
    header: 1,
    raw: false,
    blankrows: false,
  });
  return normalizeMatrix(matrix, filename);
}

export function parsePasteText(text: string): ImportPreview {
  const trimmed = String(text || '').trim();
  if (!trimmed) return { headers: EMPTY_HEADERS, rows: [], errors: ['粘贴内容为空'], warnings: [] };
  const delimiter = trimmed.includes('\t') ? '\t' : ',';
  const matrix = trimmed.split(/\r?\n/).map((line) => splitDelimitedLine(line, delimiter));
  return normalizeMatrix(matrix, 'paste');
}

function parseCsvBuffer(buffer: Buffer): ImportPreview {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  if (!text.trim()) return { headers: EMPTY_HEADERS, rows: [], errors: ['CSV 文件为空'], warnings: [] };
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  const matrix = splitDelimitedRows(text, delimiter);
  return normalizeMatrix(matrix, 'CSV 文件');
}

function normalizeMatrix(matrix: unknown[][], sourceName: string): ImportPreview {
  const errors: string[] = [];
  const warnings: string[] = [];
  const [headerRow, ...dataRows] = matrix;
  if (!headerRow?.length) return { headers: EMPTY_HEADERS, rows: [], errors: [`${sourceName} 缺少表头`], warnings };

  const headers = headerRow.map((cell) => normalizeHeader(cell));
  const indexByField = mapHeaders(headers);
  const previewHeaders = mapPreviewHeaders(headerRow, indexByField);
  for (const field of REQUIRED_FIELDS) {
    if (indexByField[field] == null) {
      errors.push(`缺少必填列：${HEADER_ALIASES[field].join(' / ')}`);
    }
  }
  if (errors.length) return { headers: previewHeaders, rows: [], errors, warnings };

  const rows: RowInput[] = [];
  const seen = new Set<string>();
  let skippedEmpty = 0;
  for (let i = 0; i < dataRows.length; i += 1) {
    const raw = dataRows[i] || [];
    if (raw.every((cell) => !stringValue(cell))) {
      skippedEmpty += 1;
      continue;
    }
    const row: RowInput = {
      image_name: valueAt(raw, indexByField.image_name),
      item_description: valueAt(raw, indexByField.item_description),
      visual_requirements: valueAt(raw, indexByField.visual_requirements),
      copywriting: valueAt(raw, indexByField.copywriting),
    };
    const missing = REQUIRED_FIELDS.filter((field) => !row[field]);
    if (missing.length) {
      errors.push(`第 ${i + 2} 行缺少：${missing.map((field) => HEADER_ALIASES[field][1]).join('、')}`);
      continue;
    }
    const key = JSON.stringify(row);
    if (seen.has(key)) {
      warnings.push(`第 ${i + 2} 行与前面数据重复，已跳过`);
      continue;
    }
    seen.add(key);
    rows.push(row);
  }
  if (skippedEmpty) warnings.push(`已跳过 ${skippedEmpty} 行空行`);
  if (!rows.length && !errors.length) errors.push('没有可导入的数据行');
  return { headers: previewHeaders, rows, errors, warnings };
}

function normalizeHeader(value: unknown): string {
  return stringValue(value).replace(/\s+/g, '').toLowerCase();
}

function mapHeaders(headers: string[]): Record<keyof RowInput, number | undefined> {
  const result: Record<keyof RowInput, number | undefined> = {
    image_name: undefined,
    item_description: undefined,
    visual_requirements: undefined,
    copywriting: undefined,
  };
  for (const field of Object.keys(HEADER_ALIASES) as Array<keyof RowInput>) {
    const aliases = HEADER_ALIASES[field].map((alias) => alias.toLowerCase());
    result[field] = headers.findIndex((header) => aliases.includes(header));
    if (result[field] === -1) result[field] = undefined;
  }
  return result;
}

function valueAt(row: unknown[], index: number | undefined): string {
  if (index == null) return '';
  return normalizeCellText(stringValue(row[index])).slice(0, fieldLimit(index));
}

function mapPreviewHeaders(headerRow: unknown[], indexByField: Record<keyof RowInput, number | undefined>): Record<keyof RowInput, string> {
  return {
    image_name: valueAt(headerRow, indexByField.image_name) || '图片名称',
    item_description: valueAt(headerRow, indexByField.item_description) || '主体描述',
    visual_requirements: valueAt(headerRow, indexByField.visual_requirements) || '画面要求',
    copywriting: valueAt(headerRow, indexByField.copywriting) || '文案',
  };
}

function fieldLimit(_index: number): number {
  return 100000;
}

function stringValue(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeCellText(value: string): string {
  return value.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (char === delimiter && !quoted) {
      cells.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current);
  return cells;
}

function splitDelimitedRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (char === delimiter && !quoted) {
      row.push(current);
      current = '';
      continue;
    }
    if ((char === '\n' || char === '\r') && !quoted) {
      row.push(current);
      rows.push(row);
      row = [];
      current = '';
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      continue;
    }
    current += char;
  }

  if (current || row.length) {
    row.push(current);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((cell) => stringValue(cell)));
}
