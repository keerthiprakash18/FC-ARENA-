import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ResultsModule } from '../results/results.module.js';
import { EventCupAdminController, EventCupController } from './event-cup.controller.js';
import { EventCupService } from './event-cup.service.js';

@Module({
  imports: [AuthModule, ResultsModule],
  controllers: [EventCupController, EventCupAdminController],
  providers: [EventCupService],
  exports: [EventCupService],
})
export class EventCupModule {}
