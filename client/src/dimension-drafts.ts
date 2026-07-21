import type { RowInput, SourceType } from './api.js';

export type DimensionDraft = {
  id: string;
  source: 'file' | 'manual';
  row: RowInput;
};

let fallbackIdSequence = 0;

export function createDimensionDraftId(
  randomUUID: (() => string) | null = globalThis.crypto?.randomUUID?.bind(globalThis.crypto) ?? null,
) {
  if (randomUUID) return randomUUID();
  fallbackIdSequence += 1;
  return `draft-${Date.now().toString(36)}-${fallbackIdSequence.toString(36)}`;
}

export function appendDimensionDrafts(
  current: DimensionDraft[],
  rows: RowInput[],
  source: DimensionDraft['source'],
  makeId: () => string = createDimensionDraftId,
) {
  const seen = new Set(current.map((draft) => rowKey(draft.row)));
  const added: DimensionDraft[] = [];
  let duplicateCount = 0;
  for (const row of rows) {
    const key = rowKey(row);
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);
    added.push({ id: makeId(), source, row });
  }
  return { drafts: [...current, ...added], duplicateCount };
}

export function dimensionSource(drafts: DimensionDraft[]): SourceType {
  const sources = new Set(drafts.map((draft) => draft.source));
  if (sources.size > 1) return 'mixed';
  return sources.has('manual') ? 'manual' : 'file';
}

export function isDuplicateDimension(drafts: DimensionDraft[], row: RowInput, editingId?: string) {
  const key = rowKey(row);
  return drafts.some((draft) => draft.id !== editingId && rowKey(draft.row) === key);
}

function rowKey(row: RowInput) {
  return JSON.stringify([
    row.image_name.trim(),
    row.item_description.trim(),
    row.visual_requirements.trim(),
    row.copywriting.trim(),
  ]);
}
