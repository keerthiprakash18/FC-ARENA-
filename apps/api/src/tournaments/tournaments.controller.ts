import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileInterceptor,
} from '@nestjs/platform-express';
import {
  memoryStorage,
} from 'multer';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CreateTournamentDto } from './dto/create-tournament.dto.js';
import { DeleteTournamentDto } from './dto/delete-tournament.dto.js';
import { GeneratePlayoffsDto } from './dto/generate-playoffs.dto.js';
import { EnableLeaguePlayoffsDto } from './dto/enable-league-playoffs.dto.js';
import { SetupTournamentGroupsDto } from './dto/setup-tournament-groups.dto.js';
import { AssignTournamentGroupDto } from './dto/assign-tournament-group.dto.js';
import { RegisterTournamentDto } from './dto/register-tournament.dto.js';
import { JoinSquadDto } from './dto/join-squad.dto.js';
import { ScheduleFixtureDto } from './dto/schedule-fixture.dto.js';
import { UpdateSchedulingSettingsDto } from './dto/update-scheduling-settings.dto.js';
import { UpdateTournamentSetupDto } from './dto/update-tournament-setup.dto.js';
import { UpdateEntryLimitDto } from './dto/update-entry-limit.dto.js';
import { UpdateTeamLogoPermissionDto } from './dto/update-team-logo-permission.dto.js';
import { UpdateWhatsappGroupDto } from './dto/update-whatsapp-group.dto.js';
import { UpdateTournamentWizardStepDto } from './dto/update-tournament-wizard-step.dto.js';
import {
  CloneTournamentDto,
  CreateTournamentFromTemplateDto,
  CreateTournamentTemplateDto,
} from './dto/create-tournament-template.dto.js';
import { ReviewDeadlineCaseDto } from './dto/review-deadline-case.dto.js';
import { SmartScheduleDto } from './dto/smart-schedule.dto.js';
import { ScheduleMatchdaysDto } from './dto/schedule-matchdays.dto.js';
import { FixturesService } from './fixtures.service.js';
import { TournamentFixtureResetService } from './tournament-fixture-reset.service.js';
import { TournamentDrawRestartService } from './tournament-draw-restart.service.js';
import { GroupFixturesService } from './group-fixtures.service.js';
import { PlayoffsService } from './playoffs.service.js';
import { TournamentsService } from './tournaments.service.js';
import { TournamentGroupsService } from './tournament-groups.service.js';
import { TournamentLogoService } from './tournament-logo.service.js';
import { TournamentToolsService } from './tournament-tools.service.js';

type AuthenticatedRequest = Request & {
  user: AccessTokenPayload;
};

@Controller()
@UseGuards(JwtAuthGuard)
export class TournamentsController {
  constructor(
    private readonly tournamentsService:
      TournamentsService,

    private readonly fixturesService:
      FixturesService,

    private readonly fixtureResetService:
      TournamentFixtureResetService,
    private readonly drawRestartService:
      TournamentDrawRestartService,

    private readonly tournamentGroupsService:
      TournamentGroupsService,

    private readonly groupFixturesService:
      GroupFixturesService,

    private readonly playoffsService:
      PlayoffsService,

    private readonly tournamentLogoService:
      TournamentLogoService,

    private readonly tournamentToolsService:
      TournamentToolsService,
  ) {}

  @Get('leagues/:leagueId/tournament-templates')
  listTemplates(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
  ) {
    return this.tournamentToolsService.listTemplates(request.user.sub, leagueId);
  }

  @Post('leagues/:leagueId/tournament-templates')
  createTemplate(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Body() dto: CreateTournamentTemplateDto,
  ) {
    return this.tournamentToolsService.createTemplate(request.user.sub, leagueId, dto);
  }

  @Post('tournament-templates/:templateId/create-tournament')
  createFromTemplate(
    @Req() request: AuthenticatedRequest,
    @Param('templateId') templateId: string,
    @Body() dto: CreateTournamentFromTemplateDto,
  ) {
    return this.tournamentToolsService.createFromTemplate(request.user.sub, templateId, dto);
  }

  @Post('tournaments/:tournamentId/template')
  saveAsTemplate(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: CreateTournamentTemplateDto,
  ) {
    return this.tournamentToolsService.saveTournamentAsTemplate(request.user.sub, tournamentId, dto);
  }

  @Post('tournaments/:tournamentId/clone')
  cloneTournament(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: CloneTournamentDto,
  ) {
    return this.tournamentToolsService.cloneTournament(request.user.sub, tournamentId, dto);
  }

  @Get('tournaments/:tournamentId/export')
  exportTournament(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
  ) {
    return this.tournamentToolsService.exportTournament(request.user.sub, tournamentId);
  }

  @Get('tournaments/:tournamentId/deadline-cases')
  listDeadlineCases(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
  ) {
    return this.tournamentToolsService.listDeadlineCases(request.user.sub, tournamentId);
  }

  @Post('deadline-cases/:caseId/review')
  reviewDeadlineCase(
    @Req() request: AuthenticatedRequest,
    @Param('caseId') caseId: string,
    @Body() dto: ReviewDeadlineCaseDto,
  ) {
    return this.tournamentToolsService.reviewDeadlineCase(request.user.sub, caseId, dto);
  }

  @Get('leagues/:leagueId/analytics/season')
  seasonAnalytics(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.tournamentToolsService.getSeasonAnalytics(request.user.sub, leagueId, from, to);
  }

  @Post('leagues/:leagueId/tournaments')
  createTournament(
    @Req()
    request: AuthenticatedRequest,

    @Param('leagueId')
    leagueId: string,

    @Body()
    dto: CreateTournamentDto,
  ) {
    return this.tournamentsService.createTournament(
      request.user.sub,
      leagueId,
      dto,
    );
  }

  @Get('leagues/:leagueId/tournaments')
  getLeagueTournaments(
    @Req()
    request: AuthenticatedRequest,

    @Param('leagueId')
    leagueId: string,
  ) {
    return this.tournamentsService.getLeagueTournaments(
      request.user.sub,
      leagueId,
    );
  }

  @Post(
    'tournaments/:tournamentId/logo',
  )
  @UseInterceptors(
    FileInterceptor(
      'logo',
      {
        storage:
          memoryStorage(),

        limits: {
          fileSize:
            5 * 1024 * 1024,
        },
      },
    ),
  )
  uploadTournamentLogo(
    @Req()
    request:
      AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId:
      string,

    @UploadedFile()
    file:
      Express.Multer.File,
  ) {
    return this.tournamentLogoService.uploadLogo(
      request.user.sub,
      tournamentId,
      file,
    );
  }


  @Delete(
    'tournaments/:tournamentId/logo',
  )
  removeTournamentLogo(
    @Req()
    request:
      AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId:
      string,
  ) {
    return this.tournamentLogoService.removeLogo(
      request.user.sub,
      tournamentId,
    );
  }


  @Delete(
    'tournaments/:tournamentId',
  )
  deleteTournament(
    @Req()
    request:
      AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId:
      string,

    @Body()
    dto:
      DeleteTournamentDto,
  ) {
    return this.tournamentsService.deleteTournament(
      request.user.sub,
      tournamentId,
      dto,
    );
  }


  @Get('tournaments/:tournamentId')
  getTournament(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.tournamentsService.getTournament(
      request.user.sub,
      tournamentId,
    );
  }


  @Get(
    'tournaments/:tournamentId/wizard',
  )
  getTournamentWizard(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.tournamentsService.getTournamentWizard(
      request.user.sub,
      tournamentId,
    );
  }


  @Patch('tournaments/:tournamentId/entry-limit')
  updateEntryLimit(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: UpdateEntryLimitDto,
  ) {
    return this.tournamentsService.updateEntryLimit(request.user.sub, tournamentId, dto);
  }

  @Post('tournaments/:tournamentId/prepare-fixtures')
  prepareFixtures(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
  ) {
    return this.tournamentsService.prepareFixtures(request.user.sub, tournamentId);
  }

  @Patch('tournaments/:tournamentId/team-logo-permission')
  updateTeamLogoPermission(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: UpdateTeamLogoPermissionDto,
  ) {
    return this.tournamentsService.updateTeamLogoPermission(request.user.sub, tournamentId, dto.allowActiveTeamLogoEdits);
  }

  @Patch('tournaments/:tournamentId/whatsapp-group')
  updateWhatsappGroupUrl(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: UpdateWhatsappGroupDto,
  ) {
    return this.tournamentsService.updateWhatsappGroupUrl(request.user.sub, tournamentId, dto);
  }

  @Patch(
    'tournaments/:tournamentId/setup',
  )
  updateTournamentSetup(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Body()
    dto: UpdateTournamentSetupDto,
  ) {
    return this.tournamentsService.updateTournamentSetup(
      request.user.sub,
      tournamentId,
      dto,
    );
  }


  @Patch(
    'tournaments/:tournamentId/wizard-step',
  )
  updateTournamentWizardStep(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Body()
    dto: UpdateTournamentWizardStepDto,
  ) {
    return this.tournamentsService.updateWizardStep(
      request.user.sub,
      tournamentId,
      dto,
    );
  }
  @Post(
    'tournaments/:tournamentId/open-registration',
  )
  openRegistration(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.tournamentsService.openRegistration(
      request.user.sub,
      tournamentId,
    );
  }

  @Post(
    'tournaments/:tournamentId/close-registration',
  )
  closeRegistration(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.tournamentsService.closeRegistration(
      request.user.sub,
      tournamentId,
    );
  }

  @Post(
    'tournaments/:tournamentId/register',
  )
  register(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Body()
    dto: RegisterTournamentDto,
  ) {
    return this.tournamentsService.register(
      request.user.sub,
      tournamentId,
      dto,
    );
  }

  @Post('tournaments/:tournamentId/squads/join')
  joinSquad(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: JoinSquadDto,
  ) {
    return this.tournamentsService.joinSquad(
      request.user.sub,
      tournamentId,
      dto,
    );
  }

  @Post('tournaments/:tournamentId/squads/leave')
  leaveSquad(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
  ) {
    return this.tournamentsService.leaveSquad(
      request.user.sub,
      tournamentId,
    );
  }

  @Get(
    'tournaments/:tournamentId/my-registration',
  )
  myRegistration(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.tournamentsService.getMyRegistration(
      request.user.sub,
      tournamentId,
    );
  }

  @Get(
    'tournaments/:tournamentId/registrations',
  )
  registrations(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.tournamentsService.getRegistrations(
      request.user.sub,
      tournamentId,
    );
  }

  @Post(
    'tournaments/:tournamentId/registrations/:registrationId/approve',
  )
  approve(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Param('registrationId')
    registrationId: string,
  ) {
    return this.tournamentsService.approveRegistration(
      request.user.sub,
      tournamentId,
      registrationId,
    );
  }

  @Post(
    'tournaments/:tournamentId/registrations/:registrationId/reject',
  )
  reject(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Param('registrationId')
    registrationId: string,
  ) {
    return this.tournamentsService.rejectRegistration(
      request.user.sub,
      tournamentId,
      registrationId,
    );
  }


  @Post(
    'tournaments/:tournamentId/groups/setup',
  )
  setupTournamentGroups(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Body()
    dto: SetupTournamentGroupsDto,
  ) {
    return this.tournamentGroupsService.setupGroups(
      request.user.sub,
      tournamentId,
      dto,
    );
  }

  @Get(
    'tournaments/:tournamentId/groups',
  )
  getTournamentGroups(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.tournamentGroupsService.getGroups(
      request.user.sub,
      tournamentId,
    );
  }

  @Patch(
    'tournaments/:tournamentId/registrations/:registrationId/group',
  )
  assignTournamentGroup(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Param('registrationId')
    registrationId: string,

    @Body()
    dto: AssignTournamentGroupDto,
  ) {
    return this.tournamentGroupsService.assignRegistration(
      request.user.sub,
      tournamentId,
      registrationId,
      dto,
    );
  }

  @Delete(
    'tournaments/:tournamentId/registrations/:registrationId/group',
  )
  unassignTournamentGroup(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Param('registrationId')
    registrationId: string,
  ) {
    return this.tournamentGroupsService.unassignRegistration(
      request.user.sub,
      tournamentId,
      registrationId,
    );
  }

  @Post(
    'tournaments/:tournamentId/fixtures/generate-groups',
  )
  generateGroupFixtures(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.groupFixturesService.generateGroupFixtures(
      request.user.sub,
      tournamentId,
    );
  }
  @Post(
    'tournaments/:tournamentId/fixtures/generate',
  )
  generateFixtures(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.fixturesService.generateFixtures(
      request.user.sub,
      tournamentId,
    );
  }

  @Get('tournaments/:tournamentId/fixtures/restart-with-teams-preview')
  previewDrawRestart(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
  ) {
    return this.drawRestartService.preview(request.user.sub, tournamentId);
  }

  @Post('tournaments/:tournamentId/fixtures/restart-with-teams')
  restartDrawWithTeams(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() body: { confirmation?: string },
  ) {
    return this.drawRestartService.restart(request.user.sub, tournamentId, body?.confirmation);
  }

  @Get('tournaments/:tournamentId/fixtures/full-reset-preview')
  previewFullTournamentDrawReset(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
  ) {
    return this.fixtureResetService.previewFullDraw(request.user.sub, tournamentId);
  }

  @Post('tournaments/:tournamentId/fixtures/full-reset')
  resetFullTournamentDraw(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() body: { confirmation?: string },
  ) {
    return this.fixtureResetService.resetFullDraw(request.user.sub, tournamentId, body?.confirmation);
  }

  @Get('tournaments/:tournamentId/fixtures/reset-preview')
  previewFixtureReset(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
  ) {
    return this.fixtureResetService.preview(request.user.sub, tournamentId);
  }

  @Post('tournaments/:tournamentId/fixtures/reset')
  resetFixtureDraw(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() body: { confirmation?: string },
  ) {
    return this.fixtureResetService.reset(request.user.sub, tournamentId, body?.confirmation);
  }

  @Post('tournaments/:tournamentId/fixtures/smart-schedule')
  smartSchedule(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: SmartScheduleDto,
  ) {
    return this.fixturesService.smartSchedule(request.user.sub, tournamentId, dto);
  }

  @Post('tournaments/:tournamentId/fixtures/schedule-matchdays')
  scheduleMatchdays(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: ScheduleMatchdaysDto,
  ) {
    return this.fixturesService.scheduleMatchdays(request.user.sub, tournamentId, dto);
  }

  @Get(
    'tournaments/:tournamentId/fixtures',
  )
  getFixtures(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,
  ) {
    return this.fixturesService.getFixtures(
      request.user.sub,
      tournamentId,
    );
  }


  @Post('tournaments/:tournamentId/playoffs/enable-from-league')
  enablePlayoffsFromLeague(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: EnableLeaguePlayoffsDto,
  ) {
    return this.playoffsService.enableLeaguePlayoffs(request.user.sub, tournamentId, dto);
  }

  @Patch('tournaments/:tournamentId/playoffs/league-settings')
  updateLeaguePlayoffSettings(
    @Req() request: AuthenticatedRequest,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: EnableLeaguePlayoffsDto,
  ) {
    return this.playoffsService.reconfigureLeaguePlayoffs(request.user.sub, tournamentId, dto);
  }

  @Post('tournaments/:tournamentId/playoffs/best-third-round-of-16')
  applyBestThirdFormat(@Req() request: AuthenticatedRequest, @Param('tournamentId') tournamentId: string) {
    return this.playoffsService.applyBestThirdFormat(request.user.sub, tournamentId);
  }

  @Post('tournaments/:tournamentId/playoffs/reseed')
  reseedPlayoffs(@Req() request: AuthenticatedRequest, @Param('tournamentId') tournamentId: string) {
    return this.playoffsService.generatePlayoffs(request.user.sub, tournamentId, { qualifiersPerGroup: 1 }, true);
  }

  @Post(
    'tournaments/:tournamentId/playoffs/generate',
  )
  generatePlayoffs(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Body()
    dto: GeneratePlayoffsDto,
  ) {
    return this.playoffsService.generatePlayoffs(
      request.user.sub,
      tournamentId,
      dto,
    );
  }
  @Patch(
    'tournaments/:tournamentId/scheduling-settings',
  )
  updateSchedulingSettings(
    @Req()
    request: AuthenticatedRequest,

    @Param('tournamentId')
    tournamentId: string,

    @Body()
    dto: UpdateSchedulingSettingsDto,
  ) {
    return this.fixturesService.updateSchedulingSettings(
      request.user.sub,
      tournamentId,
      dto,
    );
  }

  @Post(
    'fixtures/:fixtureId/schedule',
  )
  scheduleFixture(
    @Req()
    request: AuthenticatedRequest,

    @Param('fixtureId')
    fixtureId: string,

    @Body()
    dto: ScheduleFixtureDto,
  ) {
    return this.fixturesService.scheduleFixture(
      request.user.sub,
      fixtureId,
      dto,
    );
  }

  @Post(
    'fixtures/:fixtureId/postpone',
  )
  postponeFixture(
    @Req()
    request: AuthenticatedRequest,

    @Param('fixtureId')
    fixtureId: string,
  ) {
    return this.fixturesService.postponeFixture(
      request.user.sub,
      fixtureId,
    );
  }

  @Post(
    'fixtures/:fixtureId/cancel',
  )
  cancelFixture(
    @Req()
    request: AuthenticatedRequest,

    @Param('fixtureId')
    fixtureId: string,
  ) {
    return this.fixturesService.cancelFixture(
      request.user.sub,
      fixtureId,
    );
  }
}
