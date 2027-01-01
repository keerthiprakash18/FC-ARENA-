#!/usr/bin/env python3
"""One managed runtime pointer, two app instances, retained reversible baseline."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import time
import urllib.request

MANAGED=Path('/etc/fcarena/managed-release')
LIVE_CWD=Path('/opt/fcarena/apps/api')
SECONDARY_FLAGS=['PUSH_ENABLED','FIXTURE_DAY_REMINDERS_ENABLED','REGISTRATION_NOTIFICATIONS_ENABLED',
 'AUTH_RATE_LIMIT_CLEANUP_ENABLED','TOURNAMENT_REPORT_EXPORT_CLEANUP_ENABLED','CARD_EXPORT_CLEANUP_ENABLED',
 'ARENA_MEDIA_CLEANUP_ENABLED','OCR_RETENTION_CLEANUP_ENABLED','OCR_WORKER_ENABLED','FC_MOBILE_SYNC_ENABLED']
PORTS={'api':{'primary':4000,'secondary':4001},'web':{'primary':3000,'secondary':3001}}
UNITS=['fcarena-api','fcarena-api-secondary','fcarena-web','fcarena-web-secondary']
def command(args,timeout=180):return subprocess.check_output(args,stderr=subprocess.PIPE,timeout=timeout).decode().strip()
def property(unit,key):return command(['systemctl','show',unit,'--property='+key,'--value'])
def save(path,value,mode=0o600):
    temporary=path.with_name(path.name+'.partial')
    temporary.write_text(json.dumps(value,indent=2));temporary.chmod(mode);temporary.replace(path)
def environment(unit):
    pid=int(property(unit,'MainPID'));assert pid>0
    return dict(row.split('=',1) for row in Path('/proc',str(pid),'environ').read_text().split('\0') if '=' in row)
def encode_environment(values):
    rows=[]
    ignored={'INVOCATION_ID','JOURNAL_STREAM','SYSTEMD_EXEC_PID','NOTIFY_SOCKET','LISTEN_PID','LISTEN_FDS','LISTEN_FDNAMES'}
    for name,value in sorted(values.items()):
        if name in ignored:continue
        assert re.fullmatch('[A-Za-z_][A-Za-z0-9_]*',name) and '\0' not in value
        rows.append(name+'="'+value.replace('\\','\\\\').replace('"','\\"')+'"\n')
    return ''.join(rows)
def release_health(port,component):
    path='/api/health' if component=='api' else '/web-release'
    with urllib.request.urlopen(f'http://127.0.0.1:{port}'+path,timeout=10) as response:data=json.load(response)
    if component=='web':return data['release']
    assert data['success'] and data['data']['database']=='connected' and data['data']['redis']=='connected'
    return data['data']['runtime']['release']
def wait_all(sha):
    for attempt in range(45):
        try:
            if all(release_health(port,kind)==sha for kind,roles in PORTS.items() for port in roles.values()):return
        except Exception:pass
        time.sleep(2)
    raise RuntimeError('Managed replicas failed exact release health')

def require_staging_proof(path,runtime,sha,expected_old,now=None):
    """Accept only a fresh, private proof from this exact candidate stage."""
    source=Path(path)
    assert not source.is_symlink() and source.resolve().parent==runtime.resolve().parent,'Staging proof must belong to this candidate stage'
    metadata=source.stat()
    assert source.is_file() and metadata.st_uid==0 and metadata.st_mode&0o077==0,'Staging proof must be a private root-owned file'
    proof=json.loads(source.read_text())
    assert proof['status']=='PASS' and proof['release']==sha and proof['baselineRelease']==expected_old,'Staging proof does not match the candidate and current baseline'
    assert all(proof[key] is True for key in ['crossInstanceRedis','replicaFailover','realBrowser','realAuthenticatedAPI']),'Authenticated API, real browser, Redis and failover evidence must all pass'
    verified=dt.datetime.fromisoformat(proof['verifiedAtUtc'])
    assert verified.tzinfo is not None,'Staging proof timestamp must include its timezone'
    now=now or dt.datetime.now(dt.timezone.utc)
    assert dt.timedelta(minutes=-5)<=now-verified<=dt.timedelta(hours=24),'Staging proof is stale or from the future'
    return proof

SOCIAL_MIGRATION='migrations/20261122160000_social_sign_in/migration.sql'
SOCIAL_MIGRATION_HASH='8264b8fc5ff9988e5b481d4a6788279c32a1cb9b85d66274793eda69f4683249'
DUO_MIGRATION='migrations/20261123080000_duo_game_progress/migration.sql'
DUO_MIGRATION_HASH='535fe0d0d583efb5fc80630d3fa5c7bc2e2a4170f3727926bf8d80f69acb1a20'
DUO_SCHEMA_FIELD=b'  duoGameProgress             Json?\n'
ANNOUNCEMENT_COMPAT_MIGRATION='migrations/20261203090000_announcement_notification_compatibility/migration.sql'
ANNOUNCEMENT_COMPAT_HASH='3dd2c6d3aafce2996dde318ed2b59aa9f29d456e2c4f337e2d12dc664c7bcb39'
ANNOUNCEMENT_SCOPE_MIGRATION='migrations/20261203100000_scoped_announcements/migration.sql'
ANNOUNCEMENT_SCOPE_HASH='38edd0c68259041f7137a693a761165ba4f0d6a594d3d34eac4cd9b53779d1d7'
ANNOUNCEMENT_ENUM_LINES=[b'  ANNOUNCEMENT_PUBLISHED\n',b'  PUBLISHED_SCOPED\n']
ANNOUNCEMENT_SCOPE_LINES=[
 b'  announcements    Announcement[]\n',b'  announcements               Announcement[]\n',
 b'  leagueId        String?            @db.Uuid\n',b'  tournamentId    String?            @db.Uuid\n',
 b'  recipientCount  Int                @default(0)\n',
 b'  league League? @relation(fields: [leagueId], references: [id], onDelete: Cascade)\n',
 b'  tournament Tournament? @relation(fields: [tournamentId], references: [id], onDelete: Cascade)\n',
 b'  @@index([leagueId, publishedAt])\n',b'  @@index([tournamentId, publishedAt])\n',
]
FANTASY_MIGRATION='migrations/20261203190000_arena_fantasy/migration.sql'
FANTASY_MIGRATION_HASH='8b8f3b926622b836e515f2e36c18324465e6831521b3e1e2ba1ed2ac3d0379eb'
FANTASY_BASELINE_SCHEMA_HASH='c2fbe609431bfac0c8aaa8e90964bb2b67f647b38bc38544714afbe345aa7dbe'
FANTASY_SCHEMA_HASH='fbd75d0cbd11f8c552ee29a2c94cbcf2a587b17c284a4a149665df61d0697c76'
CLUB_LOGO_MIGRATION='migrations/20261219190000_arena_club_logo/migration.sql'
CLUB_LOGO_MIGRATION_HASH='b5bd1c850c9bfa9444e40a87472c9f46ee4ea2b3130649df86ba5166991b46a9'
CLUB_LOGO_SCHEMA_FIELD=b'  logoUrl        String?\n'
CLUB_LOGO_BASELINE_SCHEMA_HASH=FANTASY_SCHEMA_HASH
CLUB_LOGO_SCHEMA_HASH='5624275590d62a12e2ab34bb298c27147c33957b29759a2aefc540a115491c2d'
STANDING_ADJ_MIGRATION='migrations/20261221103000_tournament_standing_adjustments/migration.sql'
STANDING_ADJ_MIGRATION_HASH='6bafb1b36a14c8a60cd071c28e7de8856b28613fccc6b68f0a124a62c3ef2b36'
STANDING_ADJ_BASELINE_SCHEMA_HASH=CLUB_LOGO_SCHEMA_HASH
STANDING_ADJ_SCHEMA_HASH='61ee278ef2d1aca5cb5b32a55b5e102d11810f33cae3ad511d0f5709769daa20'
STANDING_ADJ_MATCH_MIGRATION='migrations/20261221160000_standing_adjustment_match_link/migration.sql'
STANDING_ADJ_MATCH_MIGRATION_HASH='5934183e7b1d74ab855d82d8ad1047f7d41b26e41f397ab61fa5baf4fa4230e6'
STANDING_ADJ_MATCH_BASELINE_SCHEMA_HASH=STANDING_ADJ_SCHEMA_HASH
STANDING_ADJ_MATCH_SCHEMA_HASH='146a81d5095aad4ee0280c848cc926953495f8a41e506e4aeb57bb302fcf2ed4'
COIN_ECONOMY_MIGRATION='migrations/20261229143000_coin_economy_perks/migration.sql'
COIN_ECONOMY_MIGRATION_HASH='39f2c808b7b960dbbb666abc79939d2e75a91f25d993240f3d49226324fbcd94'
COIN_ECONOMY_BASELINE_SCHEMA_HASH=STANDING_ADJ_MATCH_SCHEMA_HASH
COIN_ECONOMY_SCHEMA_HASH='47011b563e629e4d4df168bb0139acab8d8839850980a3e8183136d1861769cb'
COIN_ECONOMY_WALLET_LINES=(
 b'  title String? @db.VarChar(32)\n'
 b'  shareTheme String @default("CLASSIC") @db.VarChar(32)\n'
 b'  chatFlair String? @db.VarChar(32)\n'
 b'  pitchTheme String @default("CLASSIC") @db.VarChar(32)\n'
 b'  streakFreezes Int @default(0)\n'
)
FC_MOBILE_MIGRATION='migrations/20261229150000_fc_mobile_events_hub/migration.sql'
FC_MOBILE_MIGRATION_HASH='86b5806b5a2d89d19d67248470cf81de289eee61c56ea38413ecb893aab2b1fd'
FC_MOBILE_BASELINE_SCHEMA_HASH=COIN_ECONOMY_SCHEMA_HASH
FC_MOBILE_SCHEMA_HASH='5266cd7f2c61372c6fcac4001f5dfaff3365d83f1dbfdf5d4f42f5cc7b0dc293'
FC_MOBILE_USER_LINES=(
 b'  fcMobileItemVotes      FcMobileItemVote[]\n'
 b'  fcMobileReminders      FcMobileReminder[]\n'
)
FC_MOBILE_MODELS_BLOCK=(
 b'\nmodel FcMobileItem {\n'
 b'  id           String    @id @default(uuid()) @db.Uuid\n'
 b'  sourceHash   String    @unique @db.VarChar(64)\n'
 b'  title        String    @db.VarChar(180)\n'
 b'  type         String    @db.VarChar(24)\n'
 b'  confidence   String    @db.VarChar(16)\n'
 b'  status       String    @default("PUBLISHED") @db.VarChar(16)\n'
 b'  summary      String    @db.VarChar(320)\n'
 b'  keyRewards   Json      @default("[]")\n'
 b'  redeemCode   String?   @db.VarChar(32)\n'
 b'  startsAt     DateTime?\n'
 b'  endsAt       DateTime?\n'
 b'  sourceLabel  String    @db.VarChar(80)\n'
 b'  sourceUrl    String    @db.VarChar(500)\n'
 b'  votesWorked  Int       @default(0)\n'
 b'  votesExpired Int       @default(0)\n'
 b'  createdAt    DateTime  @default(now())\n'
 b'  updatedAt    DateTime  @updatedAt\n'
 b'  votes        FcMobileItemVote[]\n'
 b'  reminders    FcMobileReminder[]\n'
 b'\n'
 b'  @@index([status, type])\n'
 b'  @@index([createdAt])\n'
 b'  @@map("fc_mobile_items")\n'
 b'}\n'
 b'\nmodel FcMobileItemVote {\n'
 b'  itemId    String   @db.Uuid\n'
 b'  userId    String   @db.Uuid\n'
 b'  vote      String   @db.VarChar(16)\n'
 b'  createdAt DateTime @default(now())\n'
 b'  item      FcMobileItem @relation(fields: [itemId], references: [id], onDelete: Cascade)\n'
 b'  user      User         @relation(fields: [userId], references: [id], onDelete: Cascade)\n'
 b'\n'
 b'  @@id([itemId, userId])\n'
 b'  @@index([userId])\n'
 b'  @@map("fc_mobile_item_votes")\n'
 b'}\n'
 b'\nmodel FcMobileReminder {\n'
 b'  itemId     String    @db.Uuid\n'
 b'  userId     String    @db.Uuid\n'
 b'  notifiedAt DateTime?\n'
 b'  createdAt  DateTime  @default(now())\n'
 b'  item       FcMobileItem @relation(fields: [itemId], references: [id], onDelete: Cascade)\n'
 b'  user       User         @relation(fields: [userId], references: [id], onDelete: Cascade)\n'
 b'\n'
 b'  @@id([itemId, userId])\n'
 b'  @@index([notifiedAt])\n'
 b'  @@map("fc_mobile_reminders")\n'
 b'}\n'
 b'\nmodel FcMobileSyncRun {\n'
 b'  id             String    @id @default(uuid()) @db.Uuid\n'
 b'  startedAt      DateTime  @default(now())\n'
 b'  finishedAt     DateTime?\n'
 b'  status         String    @db.VarChar(16)\n'
 b'  fetchedCount   Int       @default(0)\n'
 b'  publishedCount Int       @default(0)\n'
 b'  rejectedCount  Int       @default(0)\n'
 b'  errorSummary   String?   @db.VarChar(500)\n'
 b'\n'
 b'  @@index([startedAt])\n'
 b'  @@map("fc_mobile_sync_runs")\n'
 b'}\n'
)
def fc_mobile_baseline_schema(schema):
    assert schema.count(FC_MOBILE_USER_LINES)==1,'FC Mobile user relations differ from review'
    assert schema.count(FC_MOBILE_MODELS_BLOCK)==1,'FC Mobile models differ from review'
    return schema.replace(FC_MOBILE_USER_LINES,b'',1).replace(FC_MOBILE_MODELS_BLOCK,b'',1)
MATCH_CHAT_MIGRATION='migrations/20261230010000_match_chat_messages/migration.sql'
MATCH_CHAT_MIGRATION_HASH='4613dda8d3eaf8449c0267364ae3cb10a7afcebb30f1ff6ddb90104b38a20c1d'
MATCH_CHAT_BASELINE_SCHEMA_HASH=FC_MOBILE_SCHEMA_HASH
MATCH_CHAT_SCHEMA_HASH='70eeb17b66641a8b0315b581ec49861b8fc48733c50f196fc1e71db5897b1b18'
MATCH_CHAT_USER_LINES=(
 b'  matchChatMessages      MatchChatMessage[]   @relation("MatchChatSender")\n'
 b'  deletedMatchChatMsgs   MatchChatMessage[]   @relation("MatchChatDeleter")\n'
 b'  reportedMatchChatMsgs  MatchChatMessage[]   @relation("MatchChatReporter")\n'
)
MATCH_CHAT_MATCH_LINE=b'  chatMessages      MatchChatMessage[]\n'
MATCH_CHAT_MODEL_BLOCK=(
 b'\nmodel MatchChatMessage {\n'
 b'  id               String    @id @default(uuid()) @db.Uuid\n'
 b'  matchId          String    @db.Uuid\n'
 b'  senderUserId     String    @db.Uuid\n'
 b'  senderSide       String    @db.VarChar(8)\n'
 b'  body             String    @db.VarChar(400)\n'
 b'  reportedAt       DateTime?\n'
 b'  reportedByUserId String?   @db.Uuid\n'
 b'  reportReason     String?   @db.VarChar(240)\n'
 b'  deletedAt        DateTime?\n'
 b'  deletedByUserId  String?   @db.Uuid\n'
 b'  createdAt        DateTime  @default(now())\n'
 b'\n'
 b'  match      Match @relation(fields: [matchId], references: [id], onDelete: Cascade)\n'
 b'  sender     User  @relation("MatchChatSender", fields: [senderUserId], references: [id], onDelete: Cascade)\n'
 b'  deletedBy  User? @relation("MatchChatDeleter", fields: [deletedByUserId], references: [id], onDelete: SetNull)\n'
 b'  reportedBy User? @relation("MatchChatReporter", fields: [reportedByUserId], references: [id], onDelete: SetNull)\n'
 b'\n'
 b'  @@index([matchId, createdAt])\n'
 b'  @@index([matchId, senderUserId, createdAt])\n'
 b'  @@map("match_chat_messages")\n'
 b'}\n'
)
def match_chat_baseline_schema(schema):
    assert schema.count(MATCH_CHAT_USER_LINES)==1,'Match chat user relations differ from review'
    assert schema.count(MATCH_CHAT_MATCH_LINE)==1,'Match chat match relation differs from review'
    assert schema.count(MATCH_CHAT_MODEL_BLOCK)==1,'Match chat model differs from review'
    return schema.replace(MATCH_CHAT_USER_LINES,b'',1).replace(MATCH_CHAT_MATCH_LINE,b'',1).replace(MATCH_CHAT_MODEL_BLOCK,b'',1)
PREDICTIONS_BOUNTIES_MIGRATION='migrations/20261230120000_match_predictions_bounties/migration.sql'
PREDICTIONS_BOUNTIES_MIGRATION_HASH='317c3d17bf2024661160dd695df79139d44977ca6d2acb67457cd1b9c7909652'
PREDICTIONS_BOUNTIES_BASELINE_SCHEMA_HASH=MATCH_CHAT_SCHEMA_HASH
PREDICTIONS_BOUNTIES_SCHEMA_HASH='b51c9f28460f8788475a01e299d914ee609c409e0959237dc0b6768f38ca8da7'
PREDICTIONS_BOUNTIES_USER_LINES=(
 b'  matchPredictions       MatchPrediction[]\n'
 b'  coinBountyClaims       CoinBountyClaim[]\n'
)
PREDICTIONS_BOUNTIES_MATCH_LINE=b'  predictions       MatchPrediction[]\n'
PREDICTIONS_BOUNTIES_MODELS_BLOCK=(
 b'\nmodel MatchPrediction {\n'
 b'  id          String    @id @default(uuid()) @db.Uuid\n'
 b'  matchId     String    @db.Uuid\n'
 b'  userId      String    @db.Uuid\n'
 b'  pick        String    @db.VarChar(8)\n'
 b'  status      String    @default("PENDING") @db.VarChar(16)\n'
 b'  rewardCoins Int       @default(0)\n'
 b'  settledAt   DateTime?\n'
 b'  createdAt   DateTime  @default(now())\n'
 b'  updatedAt   DateTime  @updatedAt\n'
 b'\n'
 b'  match Match @relation(fields: [matchId], references: [id], onDelete: Cascade)\n'
 b'  user  User  @relation(fields: [userId], references: [id], onDelete: Cascade)\n'
 b'\n'
 b'  @@unique([matchId, userId])\n'
 b'  @@index([userId, status])\n'
 b'  @@index([matchId, status])\n'
 b'  @@map("match_predictions")\n'
 b'}\n'
 b'\nmodel CoinBountyClaim {\n'
 b'  id          String   @id @default(uuid()) @db.Uuid\n'
 b'  userId      String   @db.Uuid\n'
 b'  weekKey     String   @db.VarChar(10)\n'
 b'  bountyKey   String   @db.VarChar(32)\n'
 b'  rewardCoins Int\n'
 b'  claimedAt   DateTime @default(now())\n'
 b'\n'
 b'  user User @relation(fields: [userId], references: [id], onDelete: Cascade)\n'
 b'\n'
 b'  @@unique([userId, weekKey, bountyKey])\n'
 b'  @@index([weekKey, bountyKey])\n'
 b'  @@map("coin_bounty_claims")\n'
 b'}\n'
)
def predictions_bounties_baseline_schema(schema):
    assert schema.count(PREDICTIONS_BOUNTIES_USER_LINES)==1,'Predictions/bounties user relations differ from review'
    assert schema.count(PREDICTIONS_BOUNTIES_MATCH_LINE)==1,'Predictions match relation differs from review'
    assert schema.count(PREDICTIONS_BOUNTIES_MODELS_BLOCK)==1,'Predictions/bounties models differ from review'
    return schema.replace(PREDICTIONS_BOUNTIES_USER_LINES,b'',1).replace(PREDICTIONS_BOUNTIES_MATCH_LINE,b'',1).replace(PREDICTIONS_BOUNTIES_MODELS_BLOCK,b'',1)
LEAGUE_CHAT_DM_MIGRATION='migrations/20261230130000_league_chat_direct_messages/migration.sql'
LEAGUE_CHAT_DM_MIGRATION_HASH='bdba26ee6ff495cbea018c636ca0c8b89993da02753372cfd49b332d5edfaf95'
LEAGUE_CHAT_DM_BASELINE_SCHEMA_HASH=PREDICTIONS_BOUNTIES_SCHEMA_HASH
LEAGUE_CHAT_DM_SCHEMA_HASH='a134b6767d198c54eac585bb91011ec5f1fbd9293c800b82fe0f66414dd6efdc'
LEAGUE_CHAT_DM_USER_LINES=(
 b'  leagueChatMessages     LeagueChatMessage[]  @relation("LeagueChatSender")\n'
 b'  deletedLeagueChatMsgs  LeagueChatMessage[]  @relation("LeagueChatDeleter")\n'
 b'  reportedLeagueChatMsgs LeagueChatMessage[]  @relation("LeagueChatReporter")\n'
 b'  sentDirectMessages     DirectMessage[]      @relation("DirectMessageSender")\n'
 b'  receivedDirectMessages DirectMessage[]      @relation("DirectMessageRecipient")\n'
 b'  deletedDirectMessages  DirectMessage[]      @relation("DirectMessageDeleter")\n'
 b'  reportedDirectMessages DirectMessage[]      @relation("DirectMessageReporter")\n'
)
LEAGUE_CHAT_DM_LEAGUE_LINE=b'  chatMessages          LeagueChatMessage[]\n'
LEAGUE_CHAT_DM_MODELS_BLOCK=(
 b'\nmodel LeagueChatMessage {\n'
 b'  id               String    @id @default(uuid()) @db.Uuid\n'
 b'  leagueId         String    @db.Uuid\n'
 b'  senderUserId     String    @db.Uuid\n'
 b'  body             String    @db.VarChar(400)\n'
 b'  reportedAt       DateTime?\n'
 b'  reportedByUserId String?   @db.Uuid\n'
 b'  reportReason     String?   @db.VarChar(240)\n'
 b'  deletedAt        DateTime?\n'
 b'  deletedByUserId  String?   @db.Uuid\n'
 b'  createdAt        DateTime  @default(now())\n'
 b'\n'
 b'  league     League @relation(fields: [leagueId], references: [id], onDelete: Cascade)\n'
 b'  sender     User   @relation("LeagueChatSender", fields: [senderUserId], references: [id], onDelete: Cascade)\n'
 b'  deletedBy  User?  @relation("LeagueChatDeleter", fields: [deletedByUserId], references: [id], onDelete: SetNull)\n'
 b'  reportedBy User?  @relation("LeagueChatReporter", fields: [reportedByUserId], references: [id], onDelete: SetNull)\n'
 b'\n'
 b'  @@index([leagueId, createdAt])\n'
 b'  @@index([leagueId, senderUserId, createdAt])\n'
 b'  @@map("league_chat_messages")\n'
 b'}\n'
 b'\nmodel DirectMessage {\n'
 b'  id               String    @id @default(uuid()) @db.Uuid\n'
 b'  senderUserId     String    @db.Uuid\n'
 b'  recipientUserId  String    @db.Uuid\n'
 b'  body             String    @db.VarChar(400)\n'
 b'  readAt           DateTime?\n'
 b'  reportedAt       DateTime?\n'
 b'  reportedByUserId String?   @db.Uuid\n'
 b'  reportReason     String?   @db.VarChar(240)\n'
 b'  deletedAt        DateTime?\n'
 b'  deletedByUserId  String?   @db.Uuid\n'
 b'  createdAt        DateTime  @default(now())\n'
 b'\n'
 b'  sender     User  @relation("DirectMessageSender", fields: [senderUserId], references: [id], onDelete: Cascade)\n'
 b'  recipient  User  @relation("DirectMessageRecipient", fields: [recipientUserId], references: [id], onDelete: Cascade)\n'
 b'  deletedBy  User? @relation("DirectMessageDeleter", fields: [deletedByUserId], references: [id], onDelete: SetNull)\n'
 b'  reportedBy User? @relation("DirectMessageReporter", fields: [reportedByUserId], references: [id], onDelete: SetNull)\n'
 b'\n'
 b'  @@index([senderUserId, recipientUserId, createdAt])\n'
 b'  @@index([recipientUserId, readAt, deletedAt])\n'
 b'  @@index([recipientUserId, senderUserId, createdAt])\n'
 b'  @@map("direct_messages")\n'
 b'}\n'
)
def league_chat_dm_baseline_schema(schema):
    assert schema.count(LEAGUE_CHAT_DM_USER_LINES)==1,'League chat/DM user relations differ from review'
    assert schema.count(LEAGUE_CHAT_DM_LEAGUE_LINE)==1,'League chat league relation differs from review'
    assert schema.count(LEAGUE_CHAT_DM_MODELS_BLOCK)==1,'League chat/DM models differ from review'
    return schema.replace(LEAGUE_CHAT_DM_USER_LINES,b'',1).replace(LEAGUE_CHAT_DM_LEAGUE_LINE,b'',1).replace(LEAGUE_CHAT_DM_MODELS_BLOCK,b'',1)
EVENT_CUP_MIGRATION='migrations/20261231140000_monthly_event_cup/migration.sql'
EVENT_CUP_MIGRATION_HASH='afd61c48a56c4fe6e848f0e2f5655333561374709114024127dd7288283c2156'
EVENT_CUP_BASELINE_SCHEMA_HASH=LEAGUE_CHAT_DM_SCHEMA_HASH
EVENT_CUP_SCHEMA_HASH='5fd558dece2b3f075d64a8769d4961a11ccef03196534ee771614535ed8ef60f'
EVENT_CUP_MODELS_MARKER=b'\n// Additive Monthly Event Cup layer'
EVENT_CUP_MODELS_SHA256='eb84b1702fde42c8081141217d2663b8d53ccb9426e5440948d95ee8f925ef00'
EVENT_CUP_USER_LINES=(
 b'  eventCampaignsCreated  EventCampaign[]      @relation("EventCampaignCreator")\n'
 b'  eventCampaignEntries   EventCampaignEntry[]\n'
 b'  eventAlertOptIns       EventCampaignAlertOptIn[]\n'
 b'  eventRefFlagsReferred  EventCampaignReferralFlag[] @relation("EventRefReferred")\n'
 b'  eventRefFlagsReferrer  EventCampaignReferralFlag[] @relation("EventRefReferrer")\n'
 b'  eventRefFlagsReviewed  EventCampaignReferralFlag[] @relation("EventRefReviewer")\n'
 b'  eventWalkoverClaims    EventCampaignWalkoverClaim[] @relation("EventWalkoverClaimant")\n'
 b'  eventWalkoverOpponents EventCampaignWalkoverClaim[] @relation("EventWalkoverOpponent")\n'
 b'  eventWalkoverDecisions EventCampaignWalkoverClaim[] @relation("EventWalkoverDecider")\n'
)
EVENT_CUP_TOURNAMENT_LINE=b'  eventCampaign       EventCampaign?\n'
EVENT_CUP_REGISTRATION_LINE=b'  eventCampaignEntry EventCampaignEntry?\n'
EVENT_CUP_MATCH_LINE=b'  eventWalkoverClaims EventCampaignWalkoverClaim[]\n'
def event_cup_baseline_schema(schema):
    assert schema.count(EVENT_CUP_USER_LINES)==1,'Event Cup user relations differ from review'
    assert schema.count(EVENT_CUP_TOURNAMENT_LINE)==1,'Event Cup tournament relation differs from review'
    assert schema.count(EVENT_CUP_REGISTRATION_LINE)==1,'Event Cup registration relation differs from review'
    assert schema.count(EVENT_CUP_MATCH_LINE)==1,'Event Cup match relation differs from review'
    assert schema.count(EVENT_CUP_MODELS_MARKER)==1,'Event Cup models marker differs from review'
    prefix,tail=schema.split(EVENT_CUP_MODELS_MARKER,1)
    assert hashlib.sha256(EVENT_CUP_MODELS_MARKER+tail).hexdigest()==EVENT_CUP_MODELS_SHA256,'Event Cup models differ from review'
    return prefix.replace(EVENT_CUP_USER_LINES,b'',1).replace(EVENT_CUP_TOURNAMENT_LINE,b'',1).replace(EVENT_CUP_REGISTRATION_LINE,b'',1).replace(EVENT_CUP_MATCH_LINE,b'',1)
WHATSAPP_GROUP_URL_MIGRATION='migrations/20270101193000_whatsapp_group_url/migration.sql'
WHATSAPP_GROUP_URL_MIGRATION_HASH='6729c578f6e0b7929a4351d0ca9333759662d8e9e446cbca4c5ed2291d8e10e5'
WHATSAPP_GROUP_URL_BASELINE_SCHEMA_HASH=EVENT_CUP_SCHEMA_HASH
WHATSAPP_GROUP_URL_SCHEMA_HASH='1df9783619b77e5c1a26ba74228578479fd458ec4e5d6898437f43d8104d1388'
WHATSAPP_GROUP_URL_TOURNAMENT_LINE=b'  whatsappGroupUrl            String?                     @db.VarChar(300)\n'
WHATSAPP_GROUP_URL_EVENT_LINE=b'  whatsappGroupUrl       String?   @db.VarChar(300)\n'
def whatsapp_group_url_baseline_schema(schema):
    assert schema.count(WHATSAPP_GROUP_URL_TOURNAMENT_LINE)==1,'WhatsApp group URL tournament column differs from review'
    assert schema.count(WHATSAPP_GROUP_URL_EVENT_LINE)==1,'WhatsApp group URL event campaign column differs from review'
    return schema.replace(WHATSAPP_GROUP_URL_TOURNAMENT_LINE,b'',1).replace(WHATSAPP_GROUP_URL_EVENT_LINE,b'',1)
STANDING_ADJ_MATCH_LINES=[
 b'  standingAdjustments TournamentStandingAdjustment[]\n',
 b'  matchId           String?   @db.Uuid\n',
 b'  match        Match?                 @relation(fields: [matchId], references: [id], onDelete: SetNull)\n',
 b'  @@index([matchId])\n',
]
STANDING_ADJ_SCHEMA_LINES=[
 b'  issuedStandingAdjustments  TournamentStandingAdjustment[] @relation("StandingAdjustmentIssuer")\n',
 b'  revokedStandingAdjustments TournamentStandingAdjustment[] @relation("StandingAdjustmentRevoker")\n',
 b'  standingAdjustments TournamentStandingAdjustment[]\n',
]
STANDING_ADJ_MODEL_BLOCK=(
 b'\nmodel TournamentStandingAdjustment {\n'
 b'  id                String    @id @default(uuid()) @db.Uuid\n'
 b'  tournamentId      String    @db.Uuid\n'
 b'  registrationId    String    @db.Uuid\n'
 b'  pointsDelta       Int       @default(0)\n'
 b'  goalsForDelta     Int       @default(0)\n'
 b'  goalsAgainstDelta Int       @default(0)\n'
 b'  reason            String    @db.VarChar(500)\n'
 b'  issuedByUserId    String    @db.Uuid\n'
 b'  issuedAt          DateTime  @default(now())\n'
 b'  revokedAt         DateTime?\n'
 b'  revokedByUserId   String?   @db.Uuid\n'
 b'  revocationNote    String?   @db.VarChar(500)\n'
 b'  createdAt         DateTime  @default(now())\n'
 b'  updatedAt         DateTime  @updatedAt\n'
 b'\n'
 b'  tournament   Tournament             @relation(fields: [tournamentId], references: [id], onDelete: Cascade)\n'
 b'  registration TournamentRegistration @relation(fields: [registrationId], references: [id], onDelete: Cascade)\n'
 b'  issuedBy     User                   @relation("StandingAdjustmentIssuer", fields: [issuedByUserId], references: [id], onDelete: Restrict)\n'
 b'  revokedBy    User?                  @relation("StandingAdjustmentRevoker", fields: [revokedByUserId], references: [id], onDelete: SetNull)\n'
 b'\n'
 b'  @@index([tournamentId, revokedAt])\n'
 b'  @@index([registrationId])\n'
 b'  @@map("tournament_standing_adjustments")\n'
 b'}\n'
)
REVIEWED_MIGRATIONS={FANTASY_MIGRATION:FANTASY_MIGRATION_HASH,SOCIAL_MIGRATION:SOCIAL_MIGRATION_HASH,DUO_MIGRATION:DUO_MIGRATION_HASH,
 ANNOUNCEMENT_COMPAT_MIGRATION:ANNOUNCEMENT_COMPAT_HASH,ANNOUNCEMENT_SCOPE_MIGRATION:ANNOUNCEMENT_SCOPE_HASH,
 CLUB_LOGO_MIGRATION:CLUB_LOGO_MIGRATION_HASH,STANDING_ADJ_MIGRATION:STANDING_ADJ_MIGRATION_HASH,
 STANDING_ADJ_MATCH_MIGRATION:STANDING_ADJ_MATCH_MIGRATION_HASH,COIN_ECONOMY_MIGRATION:COIN_ECONOMY_MIGRATION_HASH,
 FC_MOBILE_MIGRATION:FC_MOBILE_MIGRATION_HASH,MATCH_CHAT_MIGRATION:MATCH_CHAT_MIGRATION_HASH,
 PREDICTIONS_BOUNTIES_MIGRATION:PREDICTIONS_BOUNTIES_MIGRATION_HASH,
 LEAGUE_CHAT_DM_MIGRATION:LEAGUE_CHAT_DM_MIGRATION_HASH,
 EVENT_CUP_MIGRATION:EVENT_CUP_MIGRATION_HASH,
 WHATSAPP_GROUP_URL_MIGRATION:WHATSAPP_GROUP_URL_MIGRATION_HASH}

def standing_adjustment_match_baseline_schema(schema):
    adj_marker=b'model TournamentStandingAdjustment {\n'
    assert schema.count(adj_marker)==1,'TournamentStandingAdjustment model is missing'
    before,body=schema.split(adj_marker,1);fields,after=body.split(b'\n}',1)
    for line in STANDING_ADJ_MATCH_LINES[1:]:
        assert fields.count(line)==1,'Standing adjustment match link line differs from review'
        fields=fields.replace(line,b'',1)
    schema=before+adj_marker+fields+b'\n}'+after
    marker=b'model Match {\n'
    assert schema.count(marker)==1,'Match model is missing'
    before,body=schema.split(marker,1);fields,after=body.split(b'\n}',1)
    assert fields.count(STANDING_ADJ_MATCH_LINES[0])==1,'Match standingAdjustments relation differs from review'
    fields=fields.replace(STANDING_ADJ_MATCH_LINES[0],b'',1)
    return before+marker+fields+b'\n}'+after

def standing_adjustment_baseline_schema(schema):
    assert schema.count(STANDING_ADJ_MODEL_BLOCK)==1,'Standing adjustment model differs from review'
    schema=schema.replace(STANDING_ADJ_MODEL_BLOCK,b'',1)
    for line in STANDING_ADJ_SCHEMA_LINES[:2]:
        assert schema.count(line)==1,'Standing adjustment user relation differs from review'
        schema=schema.replace(line,b'',1)
    rel=STANDING_ADJ_SCHEMA_LINES[2]
    assert schema.count(rel)==2,'Standing adjustment tournament/registration relations differ from review'
    return schema.replace(rel,b'',2)

def announcement_baseline_schema(schema,migration):
    if migration==ANNOUNCEMENT_COMPAT_MIGRATION:
        for line in ANNOUNCEMENT_ENUM_LINES:
            assert schema.count(line)==1,'Announcement enum additions differ from review'
            schema=schema.replace(line,b'',1)
        return schema
    for model,lines in [('League',ANNOUNCEMENT_SCOPE_LINES[:1]),('Tournament',ANNOUNCEMENT_SCOPE_LINES[1:2]),('Announcement',ANNOUNCEMENT_SCOPE_LINES[2:])]:
        marker=b'model '+model.encode()+b' {\n'
        assert schema.count(marker)==1,'Reviewed announcement model is missing'
        before,body=schema.split(marker,1);fields,after=body.split(b'\n}',1)
        for line in lines:
            assert fields.count(line)==1,'Announcement model additions differ from review'
            fields=fields.replace(line,b'',1)
        schema=before+marker+fields+b'\n}'+after
    return schema

def migration_checksums(file):
    """Historical migrations may have been applied from Windows or Linux."""
    raw=file.read_bytes();lf=raw.replace(b'\r\n',b'\n')
    return {hashlib.sha256(data).hexdigest() for data in [raw,lf,lf.replace(b'\n',b'\r\n')]}

def require_schema_parity(previous,runtime,approval=None):
    def files(root):
        folder=root/'apps/api/prisma'
        return {file.relative_to(folder).as_posix():file.read_bytes().replace(b'\r\n',b'\n')
          for file in folder.rglob('*') if file.is_file() and (file.name=='schema.prisma' or file.name=='migration.sql')}
    old,new=files(previous),files(runtime)
    assert old,'Baseline schema is missing'
    if old==new:return
    assert approval,'Schema changes require a separate approved migration rehearsal'
    added=set(new)-set(old)
    assert len(added)==1 and added<=REVIEWED_MIGRATIONS.keys() and set(old)<=set(new),'Exactly one reviewed additive migration is allowed'
    migration=next(iter(added));migration_hash=REVIEWED_MIGRATIONS[migration]
    assert {name for name in old if old[name]!=new[name]}=={'schema.prisma'},'Existing migration history changed'
    assert hashlib.sha256(new[migration]).hexdigest()==migration_hash,'Unreviewed migration SQL'
    if migration==FANTASY_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==FANTASY_BASELINE_SCHEMA_HASH,'Fantasy baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==FANTASY_SCHEMA_HASH,'Fantasy changed unrelated schema'
    if migration==DUO_MIGRATION:
        assert new['schema.prisma'].count(DUO_SCHEMA_FIELD)==1 and new['schema.prisma'].replace(DUO_SCHEMA_FIELD,b'',1)==old['schema.prisma'],'Duo migration may only add its nullable progress field'
    if migration in [ANNOUNCEMENT_COMPAT_MIGRATION,ANNOUNCEMENT_SCOPE_MIGRATION]:
        assert announcement_baseline_schema(new['schema.prisma'],migration)==old['schema.prisma'],'Announcement migration changed unrelated schema'
    if migration==CLUB_LOGO_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==CLUB_LOGO_BASELINE_SCHEMA_HASH,'Club logo baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==CLUB_LOGO_SCHEMA_HASH,'Club logo changed unrelated schema'
        assert new['schema.prisma'].count(CLUB_LOGO_SCHEMA_FIELD)==1 and new['schema.prisma'].replace(CLUB_LOGO_SCHEMA_FIELD,b'',1)==old['schema.prisma'],'Club logo migration may only add nullable logoUrl'
    if migration==STANDING_ADJ_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==STANDING_ADJ_BASELINE_SCHEMA_HASH,'Standing adjustment baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==STANDING_ADJ_SCHEMA_HASH,'Standing adjustment changed unrelated schema'
        assert standing_adjustment_baseline_schema(new['schema.prisma'])==old['schema.prisma'],'Standing adjustment migration changed unrelated schema'
    if migration==STANDING_ADJ_MATCH_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==STANDING_ADJ_MATCH_BASELINE_SCHEMA_HASH,'Standing adjustment match link baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==STANDING_ADJ_MATCH_SCHEMA_HASH,'Standing adjustment match link changed unrelated schema'
        assert standing_adjustment_match_baseline_schema(new['schema.prisma'])==old['schema.prisma'],'Standing adjustment match link migration changed unrelated schema'
    if migration==COIN_ECONOMY_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==COIN_ECONOMY_BASELINE_SCHEMA_HASH,'Coin economy baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==COIN_ECONOMY_SCHEMA_HASH,'Coin economy changed unrelated schema'
        assert new['schema.prisma'].count(COIN_ECONOMY_WALLET_LINES)==1 and new['schema.prisma'].replace(COIN_ECONOMY_WALLET_LINES,b'',1)==old['schema.prisma'],'Coin economy migration changed unrelated schema'
    if migration==FC_MOBILE_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==FC_MOBILE_BASELINE_SCHEMA_HASH,'FC Mobile baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==FC_MOBILE_SCHEMA_HASH,'FC Mobile changed unrelated schema'
        assert fc_mobile_baseline_schema(new['schema.prisma'])==old['schema.prisma'],'FC Mobile migration changed unrelated schema'
    if migration==MATCH_CHAT_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==MATCH_CHAT_BASELINE_SCHEMA_HASH,'Match chat baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==MATCH_CHAT_SCHEMA_HASH,'Match chat changed unrelated schema'
        assert match_chat_baseline_schema(new['schema.prisma'])==old['schema.prisma'],'Match chat migration changed unrelated schema'
    if migration==PREDICTIONS_BOUNTIES_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==PREDICTIONS_BOUNTIES_BASELINE_SCHEMA_HASH,'Predictions/bounties baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==PREDICTIONS_BOUNTIES_SCHEMA_HASH,'Predictions/bounties changed unrelated schema'
        assert predictions_bounties_baseline_schema(new['schema.prisma'])==old['schema.prisma'],'Predictions/bounties migration changed unrelated schema'
    if migration==LEAGUE_CHAT_DM_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==LEAGUE_CHAT_DM_BASELINE_SCHEMA_HASH,'League chat/DM baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==LEAGUE_CHAT_DM_SCHEMA_HASH,'League chat/DM changed unrelated schema'
        assert league_chat_dm_baseline_schema(new['schema.prisma'])==old['schema.prisma'],'League chat/DM migration changed unrelated schema'
    if migration==EVENT_CUP_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==EVENT_CUP_BASELINE_SCHEMA_HASH,'Event Cup baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==EVENT_CUP_SCHEMA_HASH,'Event Cup changed unrelated schema'
        assert event_cup_baseline_schema(new['schema.prisma'])==old['schema.prisma'],'Event Cup migration changed unrelated schema'
    if migration==WHATSAPP_GROUP_URL_MIGRATION:
        assert hashlib.sha256(old['schema.prisma']).hexdigest()==WHATSAPP_GROUP_URL_BASELINE_SCHEMA_HASH,'WhatsApp group URL baseline schema differs from review'
        assert hashlib.sha256(new['schema.prisma']).hexdigest()==WHATSAPP_GROUP_URL_SCHEMA_HASH,'WhatsApp group URL changed unrelated schema'
        assert whatsapp_group_url_baseline_schema(new['schema.prisma'])==old['schema.prisma'],'WhatsApp group URL migration changed unrelated schema'
    assert approval['status']=='APPLIED_AND_VERIFIED' and approval['approvedBy']=='owner'
    assert approval['baselineRuntime']==str(previous.resolve()) and approval['candidateRuntime']==str(runtime.resolve())
    assert approval['baselineSchemaSha256']==hashlib.sha256(old['schema.prisma']).hexdigest()
    assert approval['candidateSchemaSha256']==hashlib.sha256(new['schema.prisma']).hexdigest()
    assert approval['migrationSha256']==migration_hash

def approved_schema_proof(path,runtime,sha,expected_old):
    """Verify an already-applied migration. Never applies SQL or infers approval."""
    if not path:return None
    source=Path(path);metadata=source.stat()
    assert not source.is_symlink() and metadata.st_uid==0 and metadata.st_mode&0o077==0,'Approval must be a private root-owned file'
    proof=json.loads(source.read_text())
    assert proof['release']==sha and proof['baselineRelease']==expected_old
    assert proof['approvedBy']=='owner' and proof['status']=='APPLIED_AND_VERIFIED'
    now=dt.datetime.now(dt.timezone.utc)
    approved=dt.datetime.fromisoformat(proof['approvedAt'])
    assert dt.timedelta(0)<=now-approved<=dt.timedelta(hours=24),'Migration approval expired'
    rehearsal=json.loads(Path(proof['rehearsal']).read_text())
    assert rehearsal['status']=='PASS' and rehearsal['release']==sha and rehearsal['baselineRelease']==expected_old
    assert rehearsal['migrationSha256'] in REVIEWED_MIGRATIONS.values() and rehearsal['migrationSha256']==proof['migrationSha256'] and rehearsal['postgresMajor']==17
    assert all(rehearsal[key] for key in ['existingDataPreserved','baselineAfterMigrationHealthy','candidateAfterMigrationHealthy'])
    backup=json.loads(Path('/var/backups/fcarena-encrypted/latest.json').read_text())
    receipt=json.loads(Path('/var/backups/fcarena-encrypted/offhost-receipt.json').read_text())
    assert proof['backupSha256']==backup['latestSha256']==receipt['sha256']
    assert backup['latestFile']==receipt['file'] and backup['unavailableProviderAssets']==0
    assert dt.datetime.fromisoformat(receipt['lastVerifiedRestoreAt'])>=dt.datetime.fromisoformat(backup['lastLocalBackupAt'])
    sql='SELECT json_agg(row_to_json(m)) FROM (SELECT migration_name, checksum, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back FROM "_prisma_migrations" ORDER BY migration_name) m'
    ledger=json.loads(command(['docker','exec','fc-arena-postgres','sh','-ec',
      'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -Atq -v ON_ERROR_STOP=1 -c "$1"','approved-ledger',sql]))
    assert ledger==proof['appliedLedger'],'Production migration state differs from approval'
    expected={file.parent.name:migration_checksums(file) for file in (runtime/'apps/api/prisma/migrations').glob('*/migration.sql')}
    assert len(ledger)==len(expected) and all(row['finished'] and not row['rolled_back'] and row['checksum'] in expected.get(row['migration_name'],set()) for row in ledger)
    return proof
def launcher(component,role):
    current=json.loads((MANAGED/'current.json').read_text());runtime=Path(current['runtime']).resolve();sha=current['release']
    assert re.fullmatch('[0-9a-f]{40}',sha) and runtime.parent.parent==Path('/opt/fcarena-deployments') and runtime.name=='runtime'
    env=dict(os.environ,NODE_ENV='production',FC_ARENA_RELEASE_SHA=sha,FC_ARENA_INSTANCE_ROLE=role,FC_ARENA_INSTANCE_ID=component+'-'+role)
    if component=='api':
        os.chdir(LIVE_CWD);env.update(PORT=str(PORTS['api'][role]),HOST='127.0.0.1')
        if role=='secondary':env.update({key:'false' for key in SECONDARY_FLAGS})
        argv=['/usr/bin/node',str(runtime/'apps/api/dist/main.js')]
    else:
        os.chdir(runtime/'apps/web');env.update(VERCEL_GIT_COMMIT_SHA=sha,GITHUB_SHA=sha,NEXT_DEPLOYMENT_ID=sha[:32])
        argv=['/usr/bin/node',str(runtime/'node_modules/next/dist/bin/next'),'start','-H','127.0.0.1','-p',str(PORTS['web'][role])]
    os.execve(argv[0],argv,env)
def managed_override_name(names):
    count=max([len(re.match('z*',name).group()) for name in names]+[0])+1
    name='z'*count+'-managed.conf';assert len(name)<=255 and all(name>old for old in names)
    return name
def dropin(unit):
    names=[Path(raw).name for raw in property(unit,'DropInPaths').split()]
    name=managed_override_name(names)
    target=Path('/etc/systemd/system')/(unit+'.service.d')/name;assert not target.exists();return target
def service(component,role,cache):
    user='fcarena-'+component
    memory='1280M' if component=='api' else '768M';high='768M' if component=='api' else '384M'
    rw='/var/lib/fcarena/storage /opt/fcarena/storage/match-results /opt/fcarena/apps/api/storage /opt/fcarena/apps/api/uploads' if component=='api' else str(cache)
    cwd=LIVE_CWD.as_posix() if component=='api' else cache.parent.parent.as_posix()
    return f'''[Unit]
Description=FC Arena {component} {role} managed runtime
After=network-online.target
StartLimitIntervalSec=60
StartLimitBurst=20
[Service]
User={user}
Group={user}
WorkingDirectory={cwd}
EnvironmentFile=
EnvironmentFile={MANAGED}/{component}.env
ExecStart=
ExecStart=/usr/bin/python3 /opt/fcarena-ops/release/managed_runtime.py launch --component {component} --role {role}
Restart=always
RestartSec=2
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths={rw}
MemoryHigh={high}
MemoryMax={memory}
CPUWeight={'300' if component=='api' else '200'}
LimitNOFILE=65536
Slice=fcarena-app.slice
[Install]
WantedBy=multi-user.target
'''
def proxy_changes(path,text):
    updated=text.replace('http://127.0.0.1:3000','http://fcarena_web_runtime').replace('http://127.0.0.1:4000','http://fcarena_api_runtime')
    # Connection failure is bounded; non-idempotent writes are never replayed
    # after an upstream has accepted them (non_idempotent is NOT enabled).
    if path.name in ['fcarena-api','fcarena-auth.conf','fcarena-api.conf']:
        updated=re.sub(r'proxy_connect_timeout\s+\d+s;', 'proxy_connect_timeout 2s;',updated)
    return updated

def disabled_override_path(target,index):
    return target.with_name('managed-rollback-'+str(index)+'-'+str(time.time_ns())+'.disabled')

def verify_public_replicas(sha,probe=None,sleep=time.sleep):
    def public_health():
        with urllib.request.urlopen('https://api.fcarena.in/api/health',timeout=10) as response:return json.load(response)
    probe=probe or public_health;seen=set()
    # Nginx reload is asynchronous. Old workers may briefly continue routing to
    # the original primary while new workers load both upstreams.
    for attempt in range(60):
        body=probe();assert body['data']['runtime']['release']==sha
        seen.add(body['data']['runtime']['instance'])
        if seen=={'api-primary','api-secondary'}:return seen
        sleep(0.25)
    raise AssertionError('Both API replicas must actually serve public traffic')
UPSTREAMS='''upstream fcarena_api_runtime {
    least_conn;
    server 127.0.0.1:4000 max_fails=1 fail_timeout=3s;
    server 127.0.0.1:4001 max_fails=1 fail_timeout=3s;
    keepalive 16;
}
upstream fcarena_web_runtime {
    least_conn;
    server 127.0.0.1:3000 max_fails=1 fail_timeout=3s;
    server 127.0.0.1:3001 max_fails=1 fail_timeout=3s;
    keepalive 16;
}
'''
def restore(snapshot):
    if snapshot.get('previousManaged'):
        save(MANAGED/'current.json',snapshot['previousManaged'],0o644)
        for raw,content in snapshot.get('unitFiles',{}).items():Path(raw).write_text(content)
        command(['systemctl','daemon-reload'])
        for unit in UNITS:command(['systemctl','restart',unit])
        wait_all(snapshot['oldApiRelease']);return
    for raw,content in snapshot['nginx'].items():Path(raw).write_text(content)
    upstream=Path('/etc/nginx/conf.d/fcarena-managed-upstreams.conf')
    if upstream.exists():upstream.rename(upstream.with_name(upstream.name+'.disabled-'+str(time.time_ns())))
    for index,raw in enumerate(snapshot['managedDropins']):
        target=Path(raw)
        if target.exists():target.rename(disabled_override_path(target,index))
    command(['systemctl','daemon-reload'])
    for unit in ['fcarena-api-secondary','fcarena-web-secondary']:
        subprocess.run(['systemctl','disable','--now',unit],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    command(['systemctl','restart','fcarena-api']);command(['systemctl','restart','fcarena-web'])
    command(['nginx','-t']);command(['systemctl','reload','nginx'])
    for attempt in range(45):
        try:
            if release_health(4000,'api')==snapshot['oldApiRelease'] and release_health(3000,'web')==snapshot['oldWebRelease']:return
        except Exception:pass
        time.sleep(2)
    raise RuntimeError('Baseline rollback failed exact release health')
def activate(args):
    assert os.geteuid()==0 and socket.gethostname().split('.')[0]=='fcarena-prod'
    storage_policy=Path('/etc/fcarena/release-storage-policy.json')
    if storage_policy.exists():
        command(['/usr/bin/python3','/opt/fcarena-ops/release/storage_retention.py','preflight'])
    import pwd
    assert re.fullmatch('[0-9a-f]{40}',args.sha or '')
    runtime=Path(args.runtime).resolve();assert runtime.name=='runtime' and runtime.parent.parent==Path('/opt/fcarena-deployments')
    previous=json.loads((MANAGED/'current.json').read_text()) if (MANAGED/'current.json').exists() else None
    # A preparation failure before installing the primary overrides never
    # switched production. Resume only this exact candidate with both old
    # markers and original ExecStarts still intact; never treat it as deployed.
    if previous and previous['release']==args.sha and previous['runtime']==str(runtime):
        assert release_health(4000,'api')==args.expected_old and release_health(3000,'web')==args.expected_old
        assert all('managed_runtime.py' not in property('fcarena-'+kind,'ExecStart') for kind in ['api','web'])
        previous=None
    require_staging_proof(args.staging_proof,runtime,args.sha,args.expected_old)
    backup=json.loads(Path('/var/lib/fcarena-backup-state/health.json').read_text())
    assert backup['encrypted'] and backup.get('lastOffhostCopyAt') and backup.get('lastVerifiedRestoreAt')
    now=dt.datetime.now(dt.timezone.utc)
    for key,hours in [('lastLocalBackupAt',30),('lastOffhostCopyAt',48),('lastVerifiedRestoreAt',192)]:
        assert dt.timedelta(minutes=-5)<=now-dt.datetime.fromisoformat(backup[key])<=dt.timedelta(hours=hours),'Recovery proof is stale'
    assert backup['unavailableProviderAssets']==0
    old_web=Path(property('fcarena-web','WorkingDirectory'))
    schema_proof=approved_schema_proof(args.approved_schema_proof,runtime,args.sha,args.expected_old)
    require_schema_parity(old_web.parents[1],runtime,schema_proof)
    assert release_health(4000,'api')==args.expected_old and release_health(3000,'web')==args.expected_old
    old_env={component:environment('fcarena-'+component) for component in ['api','web']}
    assert all(values.get('NODE_ENV')=='production' for values in old_env.values())
    assert shutil.disk_usage(runtime).free>3*1024**3
    MANAGED.mkdir(mode=0o755,parents=True,exist_ok=True)
    ops=Path('/opt/fcarena-ops/release');ops.mkdir(mode=0o755,parents=True,exist_ok=True)
    if Path(__file__).resolve()!=ops/'managed_runtime.py':shutil.copyfile(Path(__file__),ops/'managed_runtime.py')
    (ops/'managed_runtime.py').chmod(0o644)
    cache=runtime/'apps/web/.next/cache';cache.mkdir(exist_ok=True)
    owner=pwd.getpwnam('fcarena-web');os.chown(cache,owner.pw_uid,owner.pw_gid)
    if previous:
        assert previous['release']==args.expected_old
        unit_files={}
        replacements={}
        for component in ['api','web']:
            primary=[Path(raw) for raw in property('fcarena-'+component,'DropInPaths').split() if raw.endswith('-managed.conf')]
            assert len(primary)==1
            secondary=Path('/etc/systemd/system')/('fcarena-'+component+'-secondary.service')
            for target,role in [(primary[0],'primary'),(secondary,'secondary')]:
                unit_files[str(target)]=target.read_text();replacements[target]=service(component,role,cache)
        snapshot={'previousManaged':previous,'oldApiRelease':args.expected_old,'unitFiles':unit_files}
        save(runtime.parent/'managed-rollback.private.json',snapshot)
        try:
            for target,content in replacements.items():target.write_text(content)
            save(MANAGED/'current.json',{'runtime':str(runtime),'release':args.sha},0o644)
            command(['systemctl','daemon-reload'])
            for unit in UNITS:command(['systemctl','restart',unit])
            wait_all(args.sha)
            print('MANAGED_DUAL_API_WEB_UPDATE=PASS');return
        except BaseException:restore(snapshot);raise
    for component,values in old_env.items():
        if component=='api':values.update(API_RATE_LIMIT_STORAGE='redis',API_RATE_LIMIT_READS_PER_MINUTE='12000',MATCH_REALTIME_REDIS_ENABLED='true',BACKUP_HEALTH_FILE='/var/lib/fcarena-backup-state/health.json')
        target=MANAGED/(component+'.env');encoded=encode_environment(values)
        if target.exists():assert target.read_text()==encoded,'Prepared environment changed; inspect before resuming'
        else:target.write_text(encoded);target.chmod(0o600)
    save(MANAGED/'current.json',{'runtime':str(runtime),'release':args.sha},0o644)
    for file in (old_web/'.next/static').rglob('*'):
        if not file.is_file():continue
        target=runtime/'apps/web/.next/static'/file.relative_to(old_web/'.next/static')
        if target.exists():
            assert hashlib.file_digest(file.open('rb'),'sha256').digest()==hashlib.file_digest(target.open('rb'),'sha256').digest()
        else:target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(file,target)
    paths=[Path('/etc/nginx/sites-available/fcarena-web'),Path('/etc/nginx/sites-available/fcarena-api'),Path('/etc/nginx/snippets/fcarena-auth.conf'),Path('/etc/nginx/snippets/fcarena-api.conf')]
    snapshot={'oldApiRelease':release_health(4000,'api'),'oldWebRelease':release_health(3000,'web'),
      'nginx':{str(path):path.read_text() for path in paths},'managedDropins':[]}
    assert snapshot['oldApiRelease']==args.expected_old and snapshot['oldWebRelease']==args.expected_old
    slice_file=Path('/etc/systemd/system/fcarena-app.slice')
    slice_content='[Unit]\nDescription=FC Arena bounded application memory budget\n[Slice]\nMemoryAccounting=yes\nMemoryHigh=2300M\nMemoryMax=2800M\nMemorySwapMax=512M\n'
    if slice_file.exists():assert slice_file.read_text()==slice_content
    else:slice_file.write_text(slice_content)
    for component in ['api','web']:
        primary=dropin('fcarena-'+component);snapshot['managedDropins'].append(str(primary));primary.write_text(service(component,'primary',cache));primary.chmod(0o644)
        secondary=Path('/etc/systemd/system')/('fcarena-'+component+'-secondary.service')
        if secondary.exists():
            assert property('fcarena-'+component+'-secondary','MainPID')=='0' and secondary.read_text()==service(component,'secondary',cache),'Only identical inactive candidate units may resume'
        else:secondary.write_text(service(component,'secondary',cache));secondary.chmod(0o644)
    save(runtime.parent/'managed-rollback.private.json',snapshot)
    try:
        command(['systemctl','daemon-reload'])
        for unit in UNITS:command(['systemctl','restart',unit])
        wait_all(args.sha)
        critical=['DATABASE_URL','REDIS_URL','REDIS_PASSWORD','JWT_ACCESS_SECRET','JWT_REFRESH_SECRET','CLOUDINARY_URL','CLOUDINARY_API_SECRET','BREVO_API_KEY','OCR_UPLOAD_DIR','ARENA_MEDIA_DIR']
        for component,previous in old_env.items():
            current=environment('fcarena-'+component)
            assert all(previous.get(key)==current.get(key) for key in critical),'Critical environment parity failed'
        for path in paths:path.write_text(proxy_changes(path,snapshot['nginx'][str(path)]))
        upstream=Path('/etc/nginx/conf.d/fcarena-managed-upstreams.conf');assert not upstream.exists();upstream.write_text(UPSTREAMS)
        command(['nginx','-t']);command(['systemctl','reload','nginx'])
        seen=verify_public_replicas(args.sha)
        for kind in ['api','web']:
            command(['systemctl','enable','fcarena-'+kind+'-secondary'])
        save(runtime.parent/'managed-release-evidence.json',{'status':'PASS','release':args.sha,'apiInstances':2,'webInstances':2,'workerRole':'primary only',
          'environmentParity':True,'backupHealthConfigured':True,'publicApiInstancesSeen':sorted(seen),'activatedAt':dt.datetime.now(dt.timezone.utc).isoformat()})
        print('MANAGED_DUAL_API_WEB_ACTIVATION=PASS')
    except BaseException:restore(snapshot);raise
def main():
    import fcntl
    parser=argparse.ArgumentParser();parser.add_argument('action',choices=['launch','activate','rollback']);parser.add_argument('--component',choices=['api','web']);parser.add_argument('--role',choices=['primary','secondary']);parser.add_argument('--runtime');parser.add_argument('--sha');parser.add_argument('--expected-old');parser.add_argument('--staging-proof');parser.add_argument('--approved-schema-proof');args=parser.parse_args()
    if args.action=='launch':launcher(args.component,args.role);return
    assert os.geteuid()==0
    with open('/run/lock/fcarena-release.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        if args.action=='activate':activate(args)
        else:restore(json.loads((Path(args.runtime).parent/'managed-rollback.private.json').read_text()))
if __name__=='__main__':main()
