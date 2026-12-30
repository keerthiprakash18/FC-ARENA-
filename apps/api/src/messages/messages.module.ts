import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { DirectMessagesController } from './direct-messages.controller.js';
import { DirectMessagesService } from './direct-messages.service.js';
import { ChatRealtimeService } from './chat-realtime.service.js';

@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [DirectMessagesController],
  providers: [DirectMessagesService, ChatRealtimeService],
  exports: [DirectMessagesService, ChatRealtimeService],
})
export class MessagesModule {}
