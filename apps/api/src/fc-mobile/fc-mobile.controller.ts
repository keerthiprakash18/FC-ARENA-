import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { FcMobileConfidence, FcMobileItemType, FcMobileStatus } from './fc-mobile-policy.js';
import { FcMobileService, type EventsTab } from './fc-mobile.service.js';

type AuthRequest = Request & { user: AccessTokenPayload };

class ListQuery {
  @IsOptional()
  @IsIn(['ALL', 'LIVE', 'UPCOMING', 'LEAKS', 'CODES'])
  tab?: EventsTab;
}

class PlayersQuery {
  @IsOptional() @IsString() @MaxLength(64) q?: string;
  @IsOptional() @IsString() @MaxLength(120) program?: string;
  @IsOptional() @IsString() @MaxLength(8) position?: string;
  @IsOptional() @IsIn(['ovr', 'name']) sort?: 'ovr' | 'name';
}

class SuggestItemDto {
  @IsString() @MaxLength(180) title!: string;
  @IsIn(['LIVE', 'UPCOMING', 'LEAK', 'RUMOR', 'REDEEM_CODE', 'GUIDE']) type!: FcMobileItemType;
  @IsString() @MaxLength(320) summary!: string;
  @IsOptional() @IsString() @MaxLength(32) redeemCode?: string;
  @IsOptional() @IsString() @MaxLength(500) sourceUrl?: string;
}

class VoteDto {
  @IsIn(['WORKED', 'EXPIRED'])
  vote!: 'WORKED' | 'EXPIRED';
}

class CreateItemDto {
  @IsString() @MaxLength(180) title!: string;
  @IsIn(['LIVE', 'UPCOMING', 'LEAK', 'RUMOR', 'REDEEM_CODE', 'GUIDE']) type!: FcMobileItemType;
  @IsIn(['CONFIRMED', 'LIKELY', 'RUMOR']) confidence!: FcMobileConfidence;
  @IsString() @MaxLength(320) summary!: string;
  @IsOptional() @IsArray() @IsString({ each: true }) keyRewards?: string[];
  @IsOptional() @IsString() @MaxLength(32) redeemCode?: string;
  @IsOptional() @IsString() startsAt?: string;
  @IsOptional() @IsString() endsAt?: string;
  @IsString() @MaxLength(80) sourceLabel!: string;
  @IsString() @MaxLength(500) sourceUrl!: string;
  @IsOptional() @IsBoolean() notifyAll?: boolean;
}

class UpdateStatusDto {
  @IsIn(['DRAFT', 'PUBLISHED', 'ENDED', 'EXPIRED', 'HIDDEN'])
  status!: FcMobileStatus;
}

function assertSuperAdmin(user: AccessTokenPayload) {
  if (user.role !== 'SUPER_ADMIN') {
    throw new ForbiddenException('Only platform administrators can manage FC Mobile hub entries.');
  }
}

@Controller('fc-mobile')
export class FcMobileController {
  constructor(private readonly service: FcMobileService) {}

  @Get('items')
  @UseGuards(JwtAuthGuard)
  list(@Req() req: AuthRequest, @Query() query: ListQuery) {
    return this.service.listPublic(req.user.sub, query.tab ?? 'LIVE');
  }

  @Get('players')
  @UseGuards(JwtAuthGuard)
  listPlayers(@Query() query: PlayersQuery) {
    return this.service.listPlayers({
      q: query.q,
      program: query.program,
      position: query.position,
      sort: query.sort,
    });
  }

  @Post('items/:id/vote')
  @UseGuards(JwtAuthGuard)
  vote(
    @Req() req: AuthRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: VoteDto,
  ) {
    return this.service.vote(req.user.sub, id, body.vote);
  }

  @Post('items/:id/reminder')
  @UseGuards(JwtAuthGuard)
  toggleReminder(@Req() req: AuthRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.toggleReminder(req.user.sub, id);
  }

  @Post('suggest')
  @UseGuards(JwtAuthGuard)
  suggest(@Req() req: AuthRequest, @Body() body: SuggestItemDto) {
    return this.service.suggest(req.user.sub, body, req.user.role);
  }

  @Get('admin/items')
  @UseGuards(JwtAuthGuard)
  adminList(@Req() req: AuthRequest) {
    assertSuperAdmin(req.user);
    return this.service.adminList();
  }

  @Post('admin/items')
  @UseGuards(JwtAuthGuard)
  adminCreate(@Req() req: AuthRequest, @Body() body: CreateItemDto) {
    assertSuperAdmin(req.user);
    return this.service.adminCreate(body);
  }

  @Patch('admin/items/:id/status')
  @UseGuards(JwtAuthGuard)
  adminStatus(
    @Req() req: AuthRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateStatusDto,
  ) {
    assertSuperAdmin(req.user);
    return this.service.adminUpdateStatus(id, body.status);
  }

  @Post('admin/sync')
  @UseGuards(JwtAuthGuard)
  adminSync(@Req() req: AuthRequest) {
    assertSuperAdmin(req.user);
    return this.service.adminTriggerSync();
  }
}
