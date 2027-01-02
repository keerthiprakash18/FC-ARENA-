import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { boundedRedisOptions } from './redis-options.js';
import { InFlightReads } from './in-flight-reads.js';

/**
 * Shared short-TTL JSON cache backed by Redis with in-flight coalescing
 * and fail-open behavior when Redis is unavailable or disabled in tests.
 */
@Injectable()
export class RedisCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisCacheService.name);
  private readonly inFlight = new InFlightReads();
  private redis: Redis | null = null;
  private retryAt = 0;

  private client(): Redis | null {
    if (process.env.NODE_ENV === 'test' && process.env.REDIS_CACHE_ENABLED !== 'true') {
      return null;
    }
    const configured = Boolean(process.env.REDIS_URL?.trim() || process.env.REDIS_HOST?.trim());
    if (!configured && process.env.REDIS_CACHE_ENABLED !== 'true') {
      return null;
    }
    if (!this.redis) {
      const client = new Redis(boundedRedisOptions());
      client.on('error', () => {});
      this.redis = client;
      void client.connect().catch(() => {
        this.retryAt = Date.now() + 10_000;
      });
    }
    if (Date.now() < this.retryAt) return null;
    if (this.redis.status && this.redis.status !== 'ready') return null;
    return this.redis;
  }

  onModuleDestroy(): void {
    this.redis?.disconnect();
    this.redis = null;
  }

  async getOrSetJson<T>(
    key: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
  ): Promise<T> {
    return this.inFlight.run(key, async () => {
      const redis = this.client();
      if (redis) {
        try {
          const cached = await redis.get(key);
          if (cached !== null) {
            return JSON.parse(cached) as T;
          }
        } catch {
          this.retryAt = Date.now() + 10_000;
        }
      }

      const fresh = await loader();

      const writeClient = this.client();
      if (writeClient && ttlSeconds > 0 && fresh !== undefined) {
        try {
          await writeClient.set(key, JSON.stringify(fresh), 'EX', Math.max(1, Math.floor(ttlSeconds)));
        } catch {
          this.retryAt = Date.now() + 10_000;
        }
      }

      return fresh;
    });
  }

  async del(...keys: string[]): Promise<void> {
    if (!keys.length) return;
    const redis = this.client();
    if (!redis) return;
    try {
      await redis.del(...keys);
    } catch {
      this.retryAt = Date.now() + 10_000;
      this.logger.debug?.('Redis cache delete skipped during transient outage.');
    }
  }

  async delByPrefix(prefix: string): Promise<void> {
    const redis = this.client();
    if (!redis) return;
    try {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
        cursor = nextCursor;
        if (keys.length) {
          await redis.del(...keys);
        }
      } while (cursor !== '0');
    } catch {
      this.retryAt = Date.now() + 10_000;
    }
  }
}
