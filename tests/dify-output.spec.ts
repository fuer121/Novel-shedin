import { describe, expect, it } from 'vitest';
import { extractDifyImage, extractDimensionOutput, extractStandardOutput } from '../server/utils/dify-output.js';

describe('Dify output parser', () => {
  it('extracts markdown image URL from outputs', () => {
    const result = extractDifyImage({
      workflow_run_id: 'run-1',
      data: { outputs: { result: '![生成图片](https://example.com/a.png)' } },
    });
    expect(result).toEqual({ runId: 'run-1', imageUrl: 'https://example.com/a.png' });
  });

  it('extracts bare URL from nested output', () => {
    const result = extractDifyImage({
      data: { id: 'inner-run', outputs: { result: 'https://example.com/image.jpeg' } },
    });
    expect(result).toEqual({ runId: 'inner-run', imageUrl: 'https://example.com/image.jpeg' });
  });

  it('throws when no image URL exists', () => {
    expect(() => extractDifyImage({ data: { outputs: { result: '没有图片' } } })).toThrow('图片地址');
  });

  it('extracts a standard image and visual anchor from named outputs', () => {
    const result = extractStandardOutput({
      workflow_run_id: 'standard-run',
      data: { outputs: { standard_image: 'https://example.com/standard.png', visual_anchor: '{"material":"青玉"}' } },
    });
    expect(result).toEqual({ runId: 'standard-run', imageUrl: 'https://example.com/standard.png', visualAnchor: { material: '青玉' } });
  });

  it('extracts dimension image, title and body from named outputs', () => {
    const result = extractDimensionOutput({
      data: { id: 'dimension-run', outputs: { dimension_image: '![维度图](https://example.com/front.png)', page_title: '正面形制', body: '整理后的正文' } },
    });
    expect(result).toEqual({ runId: 'dimension-run', imageUrl: 'https://example.com/front.png', pageTitle: '正面形制', body: '整理后的正文' });
  });

  it('rejects dimension outputs without copy fields', () => {
    expect(() => extractDimensionOutput({ data: { outputs: { dimension_image: 'https://example.com/front.png' } } })).toThrow('标题或正文');
  });
});
