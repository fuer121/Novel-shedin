import { afterEach, describe, expect, it, vi } from 'vitest';
import { DifyService } from '../server/dify/dify.service.js';

describe('DifyService capabilities', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('reports mock mode as ready without external credentials', () => {
    vi.stubEnv('DIFY_MOCK', '1');
    expect(new DifyService().getCapabilities()).toEqual({ three_stage_ready: true, mock_mode: true, missing: [] });
  });

  it('lists missing three-stage service configuration', () => {
    vi.stubEnv('DIFY_MOCK', '0');
    vi.stubEnv('DIFY_STANDARD_API_KEY', '');
    vi.stubEnv('DIFY_DIMENSION_API_KEY', '');
    vi.stubEnv('COMPOSE_SERVICE_URL', '');
    vi.stubEnv('COMPOSE_ASSET_UPLOAD_URL', '');
    vi.stubEnv('COMPOSE_SERVICE_TOKEN', '');
    const result = new DifyService().getCapabilities();
    expect(result.three_stage_ready).toBe(false);
    expect(result.missing).toContain('DIFY_STANDARD_API_KEY');
    expect(result.missing).toContain('COMPOSE_ASSET_UPLOAD_URL');
  });
});
