import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { PublicService } from './public.service.js';
import { PublicGrowthService } from './public-growth.service.js';
import { GrowthEventDto } from './dto/growth-event.dto.js';

@Controller('public')
export class PublicController {
  constructor(
    private readonly publicService: PublicService,
    private readonly publicGrowth: PublicGrowthService,
  ) {}

  @Get('tournaments')
  listTournaments(
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
  ) {
    return this.publicGrowth.listTournaments({
      limit: limit ? Number(limit) : undefined,
      status,
      q,
    });
  }

  @Get('tournaments/:code')
  getTournament(@Param('code') code: string) {
    return this.publicService.getTournament(code);
  }

  @Get('tournaments/:code/export')
  exportTournament(
    @Param('code') code: string,
    @Query('format') format?: string,
  ) {
    return this.publicService.exportTournament(code, format);
  }

  @Get('players')
  searchPlayers(
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    return this.publicGrowth.searchPublicPlayers(q, limit);
  }

  @Get('players/:code/opponents')
  listPlayerOpponents(
    @Param('code') code: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    return this.publicGrowth.listPlayerOpponents(code, q, limit);
  }

  @Get('players/:code')
  getPlayerProfile(@Param('code') code: string) {
    return this.publicGrowth.getPlayerProfile(code);
  }

  @Get('h2h/:playerA/:playerB')
  getHeadToHead(
    @Param('playerA') playerA: string,
    @Param('playerB') playerB: string,
  ) {
    return this.publicGrowth.getHeadToHead(playerA, playerB);
  }

  @Post('growth-event')
  recordGrowthEvent(@Body() dto: GrowthEventDto) {
    return this.publicGrowth.recordGrowthEvent(dto);
  }
}
