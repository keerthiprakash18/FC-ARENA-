import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ExperienceController } from './experience.controller.js';
import { ExperienceService } from './experience.service.js';
import { DailyRewardsController } from './daily-rewards.controller.js';
import { DailyRewardsService } from './daily-rewards.service.js';
import { CoinBountiesService } from './coin-bounties.service.js';
import { ReferralsController } from './referrals.controller.js';
import { ReferralsService } from './referrals.service.js';

@Module({
  imports: [AuthModule],
  controllers: [ExperienceController, DailyRewardsController, ReferralsController],
  providers: [ExperienceService, DailyRewardsService, CoinBountiesService, ReferralsService],
  exports: [ExperienceService, ReferralsService],
})
export class ExperienceModule {}
