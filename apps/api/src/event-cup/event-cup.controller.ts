import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  AdminRemoveEventEntryDto,
  BroadcastEventAlertDto,
  CreateEventCampaignDto,
  DecideWalkoverClaimDto,
  PublishEventProofDto,
  RegisterEventCupDto,
  ReviewReferralDto,
  SubmitExtensionRequestDto,
  SubmitWalkoverClaimDto,
  UpdateEventCampaignDto,
} from './event-cup.dto.js';
import { EventCupService } from './event-cup.service.js';

type AuthRequest = Request & { user: AccessTokenPayload };

@Controller('event-cup')
export class EventCupController {
  constructor(private readonly eventCup: EventCupService) {}

  @Get('active')
  getActive(@Req() req: Request & { user?: AccessTokenPayload }) {
    return this.eventCup.getActiveCampaign(req.user?.sub);
  }

  @Get('active/me')
  @UseGuards(JwtAuthGuard)
  getActiveAuthenticated(@Req() req: AuthRequest) {
    return this.eventCup.getActiveCampaign(req.user.sub);
  }

  @Get('campaigns')
  listPublic() {
    return this.eventCup.listPublicCampaigns();
  }

  @Get('campaigns/:slug')
  getHub(
    @Param('slug') slug: string,
    @Req() req: Request & { user?: AccessTokenPayload },
  ) {
    return this.eventCup.getCampaignHub(slug, req.user?.sub);
  }

  @Get('campaigns/:slug/me')
  @UseGuards(JwtAuthGuard)
  getHubAuthenticated(@Param('slug') slug: string, @Req() req: AuthRequest) {
    return this.eventCup.getCampaignHub(slug, req.user.sub);
  }

  @Get('campaigns/:slug/leaderboard')
  getLeaderboard(
    @Param('slug') slug: string,
    @Req() req: Request & { user?: AccessTokenPayload },
  ) {
    return this.eventCup.getReferralLeaderboard(slug, req.user?.sub);
  }

  @Get('campaigns/:slug/leaderboard/me')
  @UseGuards(JwtAuthGuard)
  getLeaderboardAuthenticated(@Param('slug') slug: string, @Req() req: AuthRequest) {
    return this.eventCup.getReferralLeaderboard(slug, req.user.sub);
  }

  @Get('campaigns/:slug/share-card')
  @UseGuards(JwtAuthGuard)
  getShareCard(
    @Param('slug') slug: string,
    @Query('kind') kind: string | undefined,
    @Req() req: AuthRequest,
  ) {
    return this.eventCup.getShareCardData(slug, kind, req.user.sub);
  }

  @Post('campaigns/:slug/register')
  @UseGuards(JwtAuthGuard)
  register(
    @Param('slug') slug: string,
    @Req() req: AuthRequest,
    @Body() dto: RegisterEventCupDto,
  ) {
    return this.eventCup.register(slug, req.user.sub, dto);
  }

  @Post('campaigns/:slug/withdraw')
  @UseGuards(JwtAuthGuard)
  withdraw(@Param('slug') slug: string, @Req() req: AuthRequest) {
    return this.eventCup.withdraw(slug, req.user.sub);
  }

  @Post('campaigns/:slug/alert-opt-in')
  @UseGuards(JwtAuthGuard)
  optIn(@Param('slug') slug: string, @Req() req: AuthRequest) {
    return this.eventCup.optInNextEventAlert(slug, req.user.sub);
  }

  @Post('campaigns/:slug/matches/:matchId/walkover-claim')
  @UseGuards(JwtAuthGuard)
  claimWalkover(
    @Param('slug') slug: string,
    @Param('matchId', new ParseUUIDPipe()) matchId: string,
    @Req() req: AuthRequest,
    @Body() dto: SubmitWalkoverClaimDto,
  ) {
    return this.eventCup.submitWalkoverClaim(slug, matchId, req.user.sub, dto);
  }

  @Post('campaigns/:slug/matches/:matchId/extension-request')
  @UseGuards(JwtAuthGuard)
  requestExtension(
    @Param('slug') slug: string,
    @Param('matchId', new ParseUUIDPipe()) matchId: string,
    @Req() req: AuthRequest,
    @Body() dto: SubmitExtensionRequestDto,
  ) {
    return this.eventCup.submitExtensionRequest(slug, matchId, req.user.sub, dto);
  }
}

@Controller('admin/event-cup')
@UseGuards(JwtAuthGuard)
export class EventCupAdminController {
  constructor(private readonly eventCup: EventCupService) {}

  @Get()
  list(@Req() req: AuthRequest) {
    return this.eventCup.adminList(req.user.sub);
  }

  @Get('host-leagues')
  listHostLeagues(@Req() req: AuthRequest) {
    return this.eventCup.adminListHostLeagues(req.user.sub);
  }

  @Post()
  create(@Req() req: AuthRequest, @Body() dto: CreateEventCampaignDto) {
    return this.eventCup.adminCreate(req.user.sub, dto);
  }

  @Patch(':id')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: AuthRequest,
    @Body() dto: UpdateEventCampaignDto,
  ) {
    return this.eventCup.adminUpdate(req.user.sub, id, dto);
  }

  @Delete(':id')
  remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: AuthRequest,
  ) {
    return this.eventCup.adminDelete(req.user.sub, id);
  }

  @Post(':id/close-registration')
  closeRegistration(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.eventCup.adminCloseRegistration(req.user.sub, id);
  }

  @Get(':id/entries')
  listEntries(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('status') status: string | undefined,
    @Query('q') q: string | undefined,
    @Req() req: AuthRequest,
  ) {
    return this.eventCup.adminListEntries(req.user.sub, id, status, q);
  }

  @Post(':id/entries/:entryId/remove')
  removeEntry(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('entryId', new ParseUUIDPipe()) entryId: string,
    @Req() req: AuthRequest,
    @Body() dto: AdminRemoveEventEntryDto,
  ) {
    return this.eventCup.adminRemoveEntry(req.user.sub, id, entryId, dto);
  }

  @Post(':id/proof')
  publishProof(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: AuthRequest,
    @Body() dto: PublishEventProofDto,
  ) {
    return this.eventCup.adminPublishProof(req.user.sub, id, dto);
  }

  @Post(':id/notify')
  broadcast(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: AuthRequest,
    @Body() dto: BroadcastEventAlertDto,
  ) {
    return this.eventCup.adminBroadcastAlert(req.user.sub, id, dto);
  }

  @Get(':id/walkover-claims')
  listClaims(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.eventCup.adminListWalkoverClaims(req.user.sub, id);
  }

  @Post(':id/walkover-claims/:claimId/decide')
  decideClaim(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('claimId', new ParseUUIDPipe()) claimId: string,
    @Req() req: AuthRequest,
    @Body() dto: DecideWalkoverClaimDto,
  ) {
    return this.eventCup.adminDecideWalkoverClaim(req.user.sub, id, claimId, dto);
  }

  @Post(':id/referrals/:referredUserId/review')
  reviewReferral(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('referredUserId', new ParseUUIDPipe()) referredUserId: string,
    @Req() req: AuthRequest,
    @Body() dto: ReviewReferralDto,
  ) {
    return this.eventCup.adminReviewReferral(req.user.sub, id, referredUserId, dto);
  }
}
