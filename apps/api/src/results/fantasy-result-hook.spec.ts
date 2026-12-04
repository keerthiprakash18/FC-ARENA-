import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { refreshFantasyAfterResult } from './fantasy-result-hook.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('post-commit fantasy reconciliation', () => {
  it('does not touch the optional feature when disabled', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'false');
    const resultsChanged = vi.fn();
    refreshFantasyAfterResult({ resultsChanged }, 'tournament');
    await Promise.resolve();
    expect(resultsChanged).not.toHaveBeenCalled();
  });

  it('schedules the committed tournament without blocking its official result', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const resultsChanged = vi.fn().mockResolvedValue(undefined);
    refreshFantasyAfterResult({ resultsChanged }, 'tournament');
    expect(resultsChanged).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(resultsChanged).toHaveBeenCalledExactlyOnceWith('tournament');
  });

  it.each(['rejection', 'throw'])('keeps a fantasy %s from failing a committed result', async mode => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const resultsChanged = mode === 'throw'
      ? vi.fn(() => { throw new Error('private diagnostic'); })
      : vi.fn().mockRejectedValue(new Error('private diagnostic'));
    expect(() => refreshFantasyAfterResult({ resultsChanged }, 'tournament')).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(warn.mock.calls[0]?.[0]).not.toContain('private diagnostic');
  });
});
