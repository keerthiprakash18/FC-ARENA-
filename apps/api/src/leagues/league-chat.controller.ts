import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ChatRealtimeService } from '../messages/chat-realtime.service.js';
import { ReportChatMessageDto, SendChatMessageDto } from '../messages/chat-utils.js';
import { LeagueChatService } from './league-chat.service.js';

type AuthenticatedRequest = Request & { user: AccessTokenPayload };

@Controller('leagues/:leagueId/chat')
@UseGuards(JwtAuthGuard)
export class LeagueChatController {
  constructor(
    private readonly leagueChat: LeagueChatService,
    private readonly authGuard: JwtAuthGuard,
    private readonly realtime: ChatRealtimeService,
  ) {}

  @Get('events')
  async stream(
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
    @Param('leagueId', new ParseUUIDPipe()) leagueId: string,
  ) {
    await this.leagueChat.assertAccess(request.user.sub, leagueId);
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
      response.write(`event: chat\ndata: ${JSON.stringify(event)}\n\n`);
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
          await this.leagueChat.assertAccess(request.user.sub, leagueId);
          lastVerifiedAt = Date.now();
        }
        if (!closed) write();
      }).catch(() => cleanup()).finally(() => { pending--; });
    };
    if (!closed && !response.writableEnded) response.write('retry: 5000\n\n');
    send({ type: 'connected', leagueId, at: new Date().toISOString() });
    unsubscribe = this.realtime.subscribe(`league:${leagueId}`, (event) => enqueue(() => send(event)));
    heartbeat = setInterval(() => enqueue(() => {
      if (response.writableLength > 65_536) cleanup();
      else if (!closed && !response.writableEnded) response.write(': heartbeat\n\n');
    }), 20_000);
    heartbeat.unref?.();
    response.on('close', cleanup);
    request.on('aborted', cleanup);
    if (response.destroyed || request.aborted) cleanup();
  }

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
