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
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ChatRealtimeService } from './chat-realtime.service.js';
import { ReportChatMessageDto, SendChatMessageDto } from './chat-utils.js';
import { DirectMessagesService } from './direct-messages.service.js';

type AuthenticatedRequest = Request & { user: AccessTokenPayload };

@Controller('messages')
@UseGuards(JwtAuthGuard)
export class DirectMessagesController {
  constructor(
    private readonly dms: DirectMessagesService,
    private readonly authGuard: JwtAuthGuard,
    private readonly realtime: ChatRealtimeService,
  ) {}

  @Get('events')
  async stream(
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ) {
    const userId = request.user.sub;
    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders?.();

    let closed = false;
    let pending = 0;
    let queue = Promise.resolve();
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let unsubscribe = () => {};
    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe();
      if (!response.writableEnded) response.end();
    };
    const send = (event: unknown) => {
      if (closed || response.writableEnded) return;
      if (response.writableLength > 65_536) { cleanup(); return; }
      response.write(`event: dm\ndata: ${JSON.stringify(event)}\n\n`);
    };
    let lastVerifiedAt = Date.now();
    const enqueue = (write: () => void) => {
      if (closed) return;
      if (pending >= 32) { cleanup(); return; }
      pending++;
      queue = queue.then(async () => {
        if (closed) return;
        if (Date.now() - lastVerifiedAt >= 15_000) {
          await this.authGuard.authenticateRequest(request);
          lastVerifiedAt = Date.now();
        }
        if (!closed) write();
      }).catch(() => cleanup()).finally(() => { pending--; });
    };
    if (!closed && !response.writableEnded) response.write('retry: 5000\n\n');
    send({ type: 'connected', at: new Date().toISOString() });
    unsubscribe = this.realtime.subscribe(`user:${userId}`, (event) => enqueue(() => send(event)));
    heartbeat = setInterval(() => enqueue(() => {
      if (response.writableLength > 65_536) cleanup();
      else if (!closed && !response.writableEnded) response.write(': heartbeat\n\n');
    }), 20_000);
    heartbeat.unref?.();
    response.on('close', cleanup);
    request.on('aborted', cleanup);
    if (response.destroyed || request.aborted) cleanup();
  }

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
