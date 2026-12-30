import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ReportChatMessageDto, SendChatMessageDto } from './chat-utils.js';
import { DirectMessagesService } from './direct-messages.service.js';

type AuthenticatedRequest = Request & { user: AccessTokenPayload };

@Controller('messages')
@UseGuards(JwtAuthGuard)
export class DirectMessagesController {
  constructor(private readonly dms: DirectMessagesService) {}

  @Get('unread-count')
  unreadCount(@Req() request: AuthenticatedRequest) {
    return this.dms.getUnreadCount(request.user.sub);
  }

  @Get('threads')
  listThreads(@Req() request: AuthenticatedRequest) {
    return this.dms.listThreads(request.user.sub);
  }

  @Get('players')
  searchPlayers(@Req() request: AuthenticatedRequest, @Query('q') q?: string) {
    return this.dms.searchPlayers(request.user.sub, q);
  }

  @Delete('item/:messageId')
  deleteMessage(
    @Req() request: AuthenticatedRequest,
    @Param('messageId', new ParseUUIDPipe()) messageId: string,
  ) {
    return this.dms.deleteMessage(request.user.sub, messageId);
  }

  @Post('item/:messageId/report')
  reportMessage(
    @Req() request: AuthenticatedRequest,
    @Param('messageId', new ParseUUIDPipe()) messageId: string,
    @Body() dto: ReportChatMessageDto,
  ) {
    return this.dms.reportMessage(request.user.sub, messageId, dto);
  }

  @Get(':peerUserId')
  getConversation(
    @Req() request: AuthenticatedRequest,
    @Param('peerUserId', new ParseUUIDPipe()) peerUserId: string,
  ) {
    return this.dms.listConversation(request.user.sub, peerUserId);
  }

  @Post(':peerUserId')
  sendMessage(
    @Req() request: AuthenticatedRequest,
    @Param('peerUserId', new ParseUUIDPipe()) peerUserId: string,
    @Body() dto: SendChatMessageDto,
  ) {
    return this.dms.sendMessage(request.user.sub, peerUserId, dto);
  }
}
