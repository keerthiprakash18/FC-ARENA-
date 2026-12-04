import { Logger } from '@nestjs/common';

export interface FantasyResultReconciler {
  resultsChanged(tournamentId: string): Promise<unknown>;
}

const logger = new Logger('FantasyResultHook');

/** Official result/dispute writes are already committed. Fantasy reads also reconcile. */
export function refreshFantasyAfterResult(
  fantasy: FantasyResultReconciler | undefined,
  tournamentId: string,
) {
  if (process.env.FANTASY_ENABLED !== 'true' || !fantasy) return;
  void Promise.resolve()
    .then(() => fantasy.resultsChanged(tournamentId))
    .catch(() => logger.warn('Fantasy reconciliation deferred; the next contest read will retry.'));
}
