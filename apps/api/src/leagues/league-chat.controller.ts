import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ReportChatMessageDto, SendChatMessageDto } from '../messages/chat-utils.js';
import { LeagueChatService } from './league-chat.service.js';

type AuthenticatedRequest = Request & { user: AccessTokenPayload };

@Controller('leagues/:leagueId/chat')
@UseGuards(JwtAuthGuard)
export class LeagueChatController {
  constructor(private readonly leagueChat: LeagueChatService) {}

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId', new ParseUUIDPipe()) leagueId: string,
  ) {
    return this.leagueChat.listMessages(request.user.sub, leagueId);
  }

  @Post()
  send(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId', new ParseUUIDPipe()) leagueId: string,
    @Body() dto: SendChatMessageDto,
  ) {
    return this.leagueChat.sendMessage(request.user.sub, leagueId, dto);
  }

  @Delete(':messageId')
  remove(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId', new ParseUUIDPipe()) leagueId: string,
    @Param('messageId', new ParseUUIDPipe()) messageId: string,
  ) {
    return this.leagueChat.deleteMessage(request.user.sub, leagueId, messageId);
  }

  @Post(':messageId/report')
  report(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId', new ParseUUIDPipe()) leagueId: string,
    @Param('messageId', new ParseUUIDPipe()) messageId: string,
    @Body() dto: ReportChatMessageDto,
  ) {
    return this.leagueChat.reportMessage(request.user.sub, leagueId, messageId, dto);
  }
}
