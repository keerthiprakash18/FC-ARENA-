import { Module } from '@nestjs/common';
import { FantasyModule } from '../fantasy/fantasy.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { MatchesModule } from '../matches/matches.module.js';
import { ResultCorrectionService } from './result-correction.service.js';
import { ResultsController } from './results.controller.js';
import { ResultsService } from './results.service.js';
import { ResultReviewService } from './result-review.service.js';

@Module({
  imports: [
    AuthModule,
    MatchesModule,
    FantasyModule,
  ],

  controllers: [
    ResultsController,
  ],

  providers: [
    ResultReviewService,
    ResultsService,
    ResultCorrectionService,
  ],

  exports: [
    ResultsService,
    ResultCorrectionService,
  ],
})
export class ResultsModule {}
