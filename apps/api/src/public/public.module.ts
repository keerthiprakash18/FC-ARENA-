import { Module } from '@nestjs/common';
import { PublicController } from './public.controller.js';
import { PublicService } from './public.service.js';
import { PublicGrowthService } from './public-growth.service.js';

@Module({
  controllers: [PublicController],
  providers: [PublicService, PublicGrowthService],
})
export class PublicModule {}
