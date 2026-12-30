import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { boundedRedisOptions } from '../security/redis-options.js';

export interface ChatRealtimeEvent {
  topic: string;
  type: string;
  at: string;
  data?: Record<string, unknown>;
}

type ChatListener = (event: ChatRealtimeEvent) => void;

@Injectable()
export class ChatRealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly origin = randomUUID();
  private readonly channel = 'fcarena:chat-events:v1';
  private readonly logger = new Logger(ChatRealtimeService.name);
  private publisher: Redis | null = null;
  private subscriber: Redis | null = null;
  private lastWarningAt = 0;
  private readonly listeners = new Map<string, Set<ChatListener>>();

  async onModuleInit() {
    if (process.env.MATCH_REALTIME_REDIS_ENABLED !== 'true') return;
    this.publisher = new Redis(boundedRedisOptions());
    this.subscriber = new Redis(boundedRedisOptions());
    this.publisher.on('error', () => {});
    this.subscriber.on('error', () => {});
    this.subscriber.on('message', (channel, body) => {
      if (channel !== this.channel || body.length > 65536) return;
      try {
        const packet = JSON.parse(body) as { origin?: string; event?: ChatRealtimeEvent };
        if (
          packet.origin === this.origin ||
          !packet.event ||
          typeof packet.event.topic !== 'string' ||
          typeof packet.event.type !== 'string' ||
          typeof packet.event.at !== 'string'
        ) {
          return;
        }
        this.deliver(packet.event);
      } catch {
        // Ignore malformed broker payloads.
      }
    });
    this.subscriber.on('ready', () => {
      void this.subscriber?.subscribe(this.channel).catch(() => this.warnUnavailable());
    });
    try {
      await Promise.all([this.publisher.connect(), this.subscriber.connect()]);
      await this.subscriber.subscribe(this.channel);
    } catch {
      this.warnUnavailable();
    }
  }

  onModuleDestroy() {
    this.publisher?.disconnect();
    this.subscriber?.disconnect();
    this.publisher = null;
    this.subscriber = null;
    this.listeners.clear();
  }

  private warnUnavailable() {
    if (Date.now() - this.lastWarningAt < 30_000) return;
    this.lastWarningAt = Date.now();
    this.logger.warn('Cross-instance chat updates unavailable; local events and fallback polling remain active.');
  }

  subscribe(topic: string, listener: ChatListener) {
    let bucket = this.listeners.get(topic);
    if (!bucket) {
      bucket = new Set<ChatListener>();
      this.listeners.set(topic, bucket);
    }
    bucket.add(listener);
    return () => {
      bucket?.delete(listener);
      if (bucket && bucket.size === 0) {
        this.listeners.delete(topic);
      }
    };
  }

  publish(topic: string, type: string, data?: Record<string, unknown>) {
    const event: ChatRealtimeEvent = {
      topic,
      type,
      at: new Date().toISOString(),
      data,
    };
    this.deliver(event);
    if (this.publisher) {
      void this.publisher
        .publish(this.channel, JSON.stringify({ origin: this.origin, event }))
        .catch(() => this.warnUnavailable());
    }
  }

  private deliver(event: ChatRealtimeEvent) {
    const bucket = this.listeners.get(event.topic);
    if (!bucket) return;
    for (const listener of bucket) {
      try {
        listener(event);
      } catch {
        // Broken subscriber must never block other listeners.
      }
    }
  }
}
