import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FantasyController } from './fantasy.controller.js';
import { FantasyService } from './fantasy.service.js';

@Module({ imports: [AuthModule], controllers: [FantasyController], providers: [FantasyService], exports: [FantasyService] })
export class FantasyModule {}
