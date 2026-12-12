import { describe, expect, it, vi } from 'vitest';
import { RedisCacheService } from './redis-cache.service.js';

describe('RedisCacheService', () => {
  it('fails open to loader and coalesces concurrent calls when Redis is disabled', async () => {
    const cache = new RedisCacheService();
    const loader = vi.fn().mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { ok: true, count: 42 };
    });

    const [a, b] = await Promise.all([
      cache.getOrSetJson('test:key', 30, loader),
      cache.getOrSetJson('test:key', 30, loader),
    ]);

    expect(a).toEqual({ ok: true, count: 42 });
    expect(b).toEqual({ ok: true, count: 42 });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('serves cached JSON from Redis on hit and falls back gracefully on Redis errors', async () => {
    const cache = new RedisCacheService();
    const mockRedis = {
      get: vi.fn().mockResolvedValueOnce(JSON.stringify({ cached: true })),
      set: vi.fn().mockResolvedValue('OK'),
      del: vi.fn().mockResolvedValue(1),
      scan: vi.fn().mockResolvedValue(['0', ['prefix:1']]),
      disconnect: vi.fn(),
    };
    (cache as unknown as { client: () => unknown }).client = () => mockRedis;

    const hitLoader = vi.fn().mockResolvedValue({ cached: false });
    await expect(cache.getOrSetJson('hit:key', 30, hitLoader)).resolves.toEqual({ cached: true });
    expect(hitLoader).not.toHaveBeenCalled();

    mockRedis.get.mockRejectedValueOnce(new Error('redis down'));
    await expect(cache.getOrSetJson('err:key', 30, hitLoader)).resolves.toEqual({ cached: false });
    expect(hitLoader).toHaveBeenCalledTimes(1);

    await cache.delByPrefix('prefix:');
    expect(mockRedis.scan).toHaveBeenCalled();
    expect(mockRedis.del).toHaveBeenCalledWith('prefix:1');
  });
});
