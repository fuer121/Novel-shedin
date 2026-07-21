import { describe, expect, it } from 'vitest';
import { appendDimensionDrafts, createDimensionDraftId, dimensionSource, isDuplicateDimension } from '../client/src/dimension-drafts.js';
import type { RowInput } from '../client/src/api.js';

describe('dimension drafts', () => {
  it('appends file and manual rows in order and reports mixed source', () => {
    let sequence = 0;
    const makeId = () => `draft-${++sequence}`;
    const file = appendDimensionDrafts([], [row('正面')], 'file', makeId);
    const mixed = appendDimensionDrafts(file.drafts, [row('背面')], 'manual', makeId);

    expect(mixed.drafts.map((draft) => draft.row.image_name)).toEqual(['正面', '背面']);
    expect(dimensionSource(mixed.drafts)).toBe('mixed');
  });

  it('skips exact duplicates across sources', () => {
    const first = appendDimensionDrafts([], [row('正面')], 'manual', () => 'manual-1');
    const merged = appendDimensionDrafts(first.drafts, [row('正面')], 'file', () => 'file-1');

    expect(merged.drafts).toHaveLength(1);
    expect(merged.duplicateCount).toBe(1);
  });

  it('allows an unchanged edit but blocks matching another row', () => {
    const first = appendDimensionDrafts([], [row('正面'), row('背面')], 'manual', (() => {
      let sequence = 0;
      return () => `draft-${++sequence}`;
    })());

    expect(isDuplicateDimension(first.drafts, row('正面'), 'draft-1')).toBe(false);
    expect(isDuplicateDimension(first.drafts, row('背面'), 'draft-1')).toBe(true);
    expect(dimensionSource(first.drafts)).toBe('manual');
  });

  it('creates unique draft ids when randomUUID is unavailable on LAN HTTP', () => {
    const first = createDimensionDraftId(null);
    const second = createDimensionDraftId(null);

    expect(first).toMatch(/^draft-/);
    expect(second).toMatch(/^draft-/);
    expect(second).not.toBe(first);
  });
});

function row(name: string): RowInput {
  return {
    image_name: name,
    item_description: `${name}主体描述`,
    visual_requirements: `${name}画面要求`,
    copywriting: `${name}文案`,
  };
}
