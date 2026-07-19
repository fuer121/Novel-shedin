import { describe, expect, it } from 'vitest';
import { extractDifyImage } from '../server/utils/dify-output.js';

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
});
