import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseFilters, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CommunityExceptionFilter } from '../arena/community-exception.filter.js';
import { FantasyService } from './fantasy.service.js';
import { CreateFantasyContestDto, CreateFantasyRoundDto, DeleteFantasyDto, ExtendFantasyRoundDeadlineDto, FantasyContestActionDto, FantasyRoundActionDto, ForceDeleteFantasyDto, SaveFantasySquadDto, UpdateFantasyContestDto, UpdateFantasyLiveRulesDto, UpdateFantasyPlayerPositionsDto, UpdateFantasyRoundDto, AttachFantasyRoundFixturesDto } from './fantasy.dto.js';

type AuthRequest = Request & { user: AccessTokenPayload };
@Controller('fantasy')
@UseGuards(JwtAuthGuard)
@UseFilters(CommunityExceptionFilter)
export class FantasyController {
  constructor(private readonly fantasy: FantasyService) {}
  @Get('config') config(@Req() request: AuthRequest) { return this.fantasy.config(request.user.sub); }
  @Get('contests') contests(@Req() request: AuthRequest) { return this.fantasy.contests(request.user.sub); }
  @Get('me') me(@Req() request: AuthRequest) { return this.fantasy.me(request.user.sub); }
  @Get('contests/:id') detail(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string) { return this.fantasy.detail(request.user.sub, id); }
  @Get('contests/:id/leaderboard') leaderboard(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Query('roundId', new ParseUUIDPipe({ optional: true })) roundId?: string) { return this.fantasy.leaderboard(request.user.sub, id, roundId); }
  @Get('contests/:id/entries/:entryId/squad') entrySquad(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Param('entryId', new ParseUUIDPipe()) entryId: string, @Query('roundId', new ParseUUIDPipe({ optional: true })) roundId?: string) {
    return this.fantasy.entrySquad(request.user.sub, id, entryId, roundId);
  }
  @Post('contests/:id/squad/preview') preview(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SaveFantasySquadDto) { return this.fantasy.previewSquad(request.user.sub, id, dto); }
  @Put('contests/:id/squad') squad(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SaveFantasySquadDto) { return this.fantasy.saveSquad(request.user.sub, id, dto); }
  @Post('tournaments/:tournamentId/contest') create(@Req() request: AuthRequest, @Param('tournamentId', new ParseUUIDPipe()) tournamentId: string,
    @Body() dto: CreateFantasyContestDto) { return this.fantasy.createContest(request.user.sub, tournamentId, dto); }
  @Post('contests/:id/rounds') round(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CreateFantasyRoundDto) { return this.fantasy.createRound(request.user.sub, id, dto); }
  @Patch('contests/:id') settings(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateFantasyContestDto) { return this.fantasy.updateContest(request.user.sub, id, dto); }
  @Delete('contests/:id') remove(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DeleteFantasyDto) { return this.fantasy.deleteContest(request.user.sub, id, dto); }
  @Post('contests/:id/force-delete') forceRemove(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ForceDeleteFantasyDto) { return this.fantasy.forceDeleteContest(request.user.sub, id, dto); }
  @Delete('contests/:id/rounds/:roundId') removeRound(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Param('roundId', new ParseUUIDPipe()) roundId: string, @Body() dto: DeleteFantasyDto) { return this.fantasy.deleteRound(request.user.sub, id, roundId, dto); }
  @Patch('contests/:id/rounds/:roundId') update(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Param('roundId', new ParseUUIDPipe()) roundId: string, @Body() dto: UpdateFantasyRoundDto) { return this.fantasy.updateRound(request.user.sub, id, roundId, dto); }
  @Patch('contests/:id/rounds/:roundId/deadline') extendDeadline(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Param('roundId', new ParseUUIDPipe()) roundId: string, @Body() dto: ExtendFantasyRoundDeadlineDto) { return this.fantasy.extendRoundDeadline(request.user.sub, id, roundId, dto); }
  @Post('contests/:id/rounds/:roundId/fixtures') attachFixtures(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Param('roundId', new ParseUUIDPipe()) roundId: string, @Body() dto: AttachFantasyRoundFixturesDto) { return this.fantasy.attachRoundFixtures(request.user.sub, id, roundId, dto); }
  @Post('contests/:id/enable-players') enablePlayers(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string) { return this.fantasy.enablePlayersMode(request.user.sub, id); }
  @Post('contests/:id/live-rules') liveRules(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateFantasyLiveRulesDto) { return this.fantasy.updateLiveRules(request.user.sub, id, dto); }
  @Post('contests/:id/refresh-players') refreshPlayers(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string) { return this.fantasy.refreshPlayers(request.user.sub, id); }
  @Put('contests/:id/player-positions') playerPositions(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateFantasyPlayerPositionsDto) { return this.fantasy.updatePlayerPositions(request.user.sub, id, dto); }
  @Post('contests/:id/actions') action(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: FantasyContestActionDto) { return this.fantasy.contestAction(request.user.sub, id, dto); }
  @Post('contests/:id/rounds/:roundId/actions') roundAction(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string,
    @Param('roundId', new ParseUUIDPipe()) roundId: string, @Body() dto: FantasyRoundActionDto) { return this.fantasy.roundAction(request.user.sub, id, roundId, dto); }
  @Get('contests/:id/audit') audit(@Req() request: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string) { return this.fantasy.audit(request.user.sub, id); }
}
