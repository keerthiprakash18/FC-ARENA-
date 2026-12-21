import {
  Body,
  Controller,
  Get,
  Header,
  Query,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CorrectResultDto } from './dto/correct-result.dto.js';
import { RejectResultDto } from './dto/reject-result.dto.js';
import { ReverseResultDto } from './dto/reverse-result.dto.js';
import { SubmitResultDto } from './dto/submit-result.dto.js';
import { ResultCorrectionService } from './result-correction.service.js';
import { ResultsService } from './results.service.js';
import { ResultReviewService } from './result-review.service.js';
import { ResultQueueDto } from './dto/result-queue.dto.js';
import { CreateStandingAdjustmentDto, RevokeStandingAdjustmentDto, StandingAdjustmentQueryDto } from './dto/standing-adjustment.dto.js';
import { SaveDuoGameDto } from './dto/save-duo-game.dto.js';

type AuthenticatedRequest =
  Request & {
    user: AccessTokenPayload;
  };

@Controller()
@UseGuards(JwtAuthGuard)
export class ResultsController {
  constructor(
    private readonly resultReviewService: ResultReviewService,
    private readonly resultsService:
      ResultsService,

    private readonly resultCorrectionService:
      ResultCorrectionService,
  ) {}

  @Get('admin/results')
  @Header('Cache-Control', 'private, no-store')
  queue(@Req() request: AuthenticatedRequest, @Query() query: ResultQueueDto) {
    return this.resultReviewService.queue(request.user.sub, query);
  }

  @Get('results/:resultSubmissionId/evidence')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  evidence(@Req() request: AuthenticatedRequest, @Param('resultSubmissionId') id: string) {
    return this.resultReviewService.evidence(request.user.sub, id);
  }

  @Post(
    'matches/:matchId/results',
  )
  submit(
    @Req()
    request: AuthenticatedRequest,

    @Param('matchId')
    matchId: string,

    @Body()
    dto: SubmitResultDto,
  ) {
    return this.resultsService.submitResult(
      request.user.sub,
      matchId,
      dto,
    );
  }

  @Get(
    'matches/:matchId/results',
  )
  getMatchResults(
    @Req()
    request: AuthenticatedRequest,

    @Param('matchId')
    matchId: string,
  ) {
    return this.resultsService.getMatchResults(
      request.user.sub,
      matchId,
    );
  }

  @Put('matches/:matchId/duo-games')
  saveDuoGame(@Req() request: AuthenticatedRequest, @Param('matchId') matchId: string, @Body() dto: SaveDuoGameDto) {
    return this.resultsService.saveDuoGame(request.user.sub, matchId, dto);
  }

  @Post(
    'results/:resultSubmissionId/confirm',
  )
  confirm(
    @Req()
    request: AuthenticatedRequest,

    @Param('resultSubmissionId')
    resultSubmissionId: string,
  ) {
    return this.resultsService.confirmResult(
      request.user.sub,
      resultSubmissionId,
    );
  }

  @Post(
    'results/:resultSubmissionId/reject',
  )
  reject(
    @Req()
    request: AuthenticatedRequest,

    @Param('resultSubmissionId')
    resultSubmissionId: string,

    @Body()
    dto: RejectResultDto,
  ) {
    return this.resultsService.rejectResult(
      request.user.sub,
      resultSubmissionId,
      dto,
    );
  }

  @Post(
    'matches/:matchId/results/correct',
  )
  correct(
    @Req()
    request: AuthenticatedRequest,

    @Param('matchId')
    matchId: string,

    @Body()
    dto: CorrectResultDto,
  ) {
    return this.resultCorrectionService.correctResult(
      request.user.sub,
      matchId,
      dto,
    );
  }

  @Post(
    'matches/:matchId/results/reverse',
  )
  reverse(
    @Req()
    request: AuthenticatedRequest,

    @Param('matchId')
    matchId: string,

    @Body()
    dto: ReverseResultDto,
  ) {
    return this.resultCorrectionService.reverseResult(
      request.user.sub,
      matchId,
      dto,
    );
  }

  @Get(
    'tournaments/:tournamentId/standings',
  )
  standings(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.resultsService.getStandings(
      request.user.sub,
      tournamentId,
    );
  }

  @Get(
    'tournaments/:tournamentId/standings/adjustments',
  )
  @Header('Cache-Control', 'private, no-store')
  listStandingAdjustments(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Query()
    query: StandingAdjustmentQueryDto,
  ) {
    return this.resultsService.getStandingAdjustments(
      request.user.sub,
      tournamentId,
      query.matchId,
    );
  }

  @Post(
    'tournaments/:tournamentId/standings/adjustments',
  )
  createStandingAdjustment(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Body()
    dto: CreateStandingAdjustmentDto,
  ) {
    return this.resultsService.createStandingAdjustment(
      request.user.sub,
      tournamentId,
      dto,
    );
  }

  @Post(
    'tournaments/:tournamentId/standings/adjustments/:adjustmentId/revoke',
  )
  revokeStandingAdjustment(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Param('adjustmentId')
    adjustmentId: string,

    @Body()
    dto: RevokeStandingAdjustmentDto,
  ) {
    return this.resultsService.revokeStandingAdjustment(
      request.user.sub,
      tournamentId,
      adjustmentId,
      dto,
    );
  }

  @Get(
    'tournaments/:tournamentId/my-statistics',
  )
  myStatistics(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.resultsService.getMyStatistics(
      request.user.sub,
      tournamentId,
    );
  }
}
