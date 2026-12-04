-- CreateEnum
CREATE TYPE "FantasyContestStatus" AS ENUM ('DRAFT', 'OPEN', 'PAUSED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FantasyRoundStatus" AS ENUM ('DRAFT', 'OPEN', 'LOCKED', 'FINALIZED');

-- CreateTable
CREATE TABLE "fantasy_contests" (
    "id" UUID NOT NULL,
    "tournamentId" UUID NOT NULL,
    "createdByUserId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" "FantasyContestStatus" NOT NULL DEFAULT 'DRAFT',
    "budget" INTEGER NOT NULL DEFAULT 100,
    "squadSize" INTEGER NOT NULL DEFAULT 5,
    "freeTransfers" INTEGER NOT NULL DEFAULT 2,
    "transferPenalty" INTEGER NOT NULL DEFAULT 4,
    "rules" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fantasy_contests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fantasy_rounds" (
    "id" UUID NOT NULL,
    "contestId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "deadlineAt" TIMESTAMP(3) NOT NULL,
    "squadSize" INTEGER NOT NULL,
    "status" "FantasyRoundStatus" NOT NULL DEFAULT 'DRAFT',
    "openedAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "finalizedAt" TIMESTAMP(3),
    "lastScoredAt" TIMESTAMP(3),
    "sourceHash" VARCHAR(64),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fantasy_rounds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fantasy_round_fixtures" (
    "id" UUID NOT NULL,
    "contestId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "fixtureId" UUID NOT NULL,
    "homeRegistrationId" UUID,
    "awayRegistrationId" UUID,

    CONSTRAINT "fantasy_round_fixtures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fantasy_assets" (
    "id" UUID NOT NULL,
    "contestId" UUID NOT NULL,
    "registrationId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "initialMemberIds" UUID[],
    "currentPrice" INTEGER NOT NULL,
    "rating" INTEGER NOT NULL,
    "provisional" BOOLEAN NOT NULL,
    "stats" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fantasy_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fantasy_valuations" (
    "id" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "price" INTEGER NOT NULL,
    "rating" INTEGER NOT NULL,
    "memberIds" UUID[],
    "available" BOOLEAN NOT NULL DEFAULT true,
    "stats" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fantasy_valuations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fantasy_entries" (
    "id" UUID NOT NULL,
    "contestId" UUID NOT NULL,
    "managerUserId" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fantasy_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fantasy_squads" (
    "id" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "picks" JSONB NOT NULL,
    "captainAssetId" UUID NOT NULL,
    "viceCaptainAssetId" UUID NOT NULL,
    "budgetUsed" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "transfersUsed" INTEGER NOT NULL DEFAULT 0,
    "transferPenaltyPoints" INTEGER NOT NULL DEFAULT 0,
    "points" INTEGER NOT NULL DEFAULT 0,
    "breakdown" JSONB NOT NULL,
    "lockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fantasy_squads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fantasy_transfers" (
    "id" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "outgoingAssetIds" UUID[],
    "incomingAssetIds" UUID[],
    "penaltyPoints" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fantasy_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fantasy_contests_tournamentId_key" ON "fantasy_contests"("tournamentId");

-- CreateIndex
CREATE INDEX "fantasy_contests_status_createdAt_idx" ON "fantasy_contests"("status", "createdAt");

-- CreateIndex
CREATE INDEX "fantasy_rounds_status_deadlineAt_idx" ON "fantasy_rounds"("status", "deadlineAt");

-- CreateIndex
CREATE UNIQUE INDEX "fantasy_rounds_contestId_number_key" ON "fantasy_rounds"("contestId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "fantasy_rounds_id_contestId_key" ON "fantasy_rounds"("id", "contestId");

-- CreateIndex
CREATE INDEX "fantasy_round_fixtures_roundId_idx" ON "fantasy_round_fixtures"("roundId");

-- CreateIndex
CREATE INDEX "fantasy_round_fixtures_fixtureId_idx" ON "fantasy_round_fixtures"("fixtureId");

-- CreateIndex
CREATE UNIQUE INDEX "fantasy_round_fixtures_contestId_fixtureId_key" ON "fantasy_round_fixtures"("contestId", "fixtureId");

-- CreateIndex
CREATE UNIQUE INDEX "fantasy_assets_contestId_registrationId_key" ON "fantasy_assets"("contestId", "registrationId");

-- CreateIndex
CREATE INDEX "fantasy_valuations_assetId_createdAt_idx" ON "fantasy_valuations"("assetId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "fantasy_valuations_roundId_assetId_key" ON "fantasy_valuations"("roundId", "assetId");

-- CreateIndex
CREATE INDEX "fantasy_entries_managerUserId_idx" ON "fantasy_entries"("managerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "fantasy_entries_contestId_managerUserId_key" ON "fantasy_entries"("contestId", "managerUserId");

-- CreateIndex
CREATE INDEX "fantasy_squads_roundId_points_idx" ON "fantasy_squads"("roundId", "points");

-- CreateIndex
CREATE UNIQUE INDEX "fantasy_squads_entryId_roundId_key" ON "fantasy_squads"("entryId", "roundId");

-- CreateIndex
CREATE INDEX "fantasy_transfers_entryId_createdAt_idx" ON "fantasy_transfers"("entryId", "createdAt");

-- AddForeignKey
ALTER TABLE "fantasy_contests" ADD CONSTRAINT "fantasy_contests_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_contests" ADD CONSTRAINT "fantasy_contests_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_rounds" ADD CONSTRAINT "fantasy_rounds_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "fantasy_contests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_round_fixtures" ADD CONSTRAINT "fantasy_round_fixtures_roundId_contestId_fkey" FOREIGN KEY ("roundId", "contestId") REFERENCES "fantasy_rounds"("id", "contestId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_round_fixtures" ADD CONSTRAINT "fantasy_round_fixtures_fixtureId_fkey" FOREIGN KEY ("fixtureId") REFERENCES "fixtures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_assets" ADD CONSTRAINT "fantasy_assets_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "fantasy_contests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_assets" ADD CONSTRAINT "fantasy_assets_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "tournament_registrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_valuations" ADD CONSTRAINT "fantasy_valuations_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "fantasy_rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_valuations" ADD CONSTRAINT "fantasy_valuations_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "fantasy_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_entries" ADD CONSTRAINT "fantasy_entries_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "fantasy_contests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_entries" ADD CONSTRAINT "fantasy_entries_managerUserId_fkey" FOREIGN KEY ("managerUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_squads" ADD CONSTRAINT "fantasy_squads_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "fantasy_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_squads" ADD CONSTRAINT "fantasy_squads_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "fantasy_rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_transfers" ADD CONSTRAINT "fantasy_transfers_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "fantasy_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fantasy_transfers" ADD CONSTRAINT "fantasy_transfers_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "fantasy_rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
