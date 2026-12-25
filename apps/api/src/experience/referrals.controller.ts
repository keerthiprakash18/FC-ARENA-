import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ReferralsService } from './referrals.service.js';

type AuthenticatedRequest = Request & { user: AccessTokenPayload };

@Controller('experience/referrals')
@UseGuards(JwtAuthGuard)
export class ReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get('me')
  mine(@Req() request: AuthenticatedRequest) {
    return this.referrals.getMyReferrals(request.user.sub);
  }
}
