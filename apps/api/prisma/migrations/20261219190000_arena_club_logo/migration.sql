-- Additive nullable column: zero rewrite, 100% backward and forward compatible.
ALTER TABLE "arena_clubs" ADD COLUMN "logoUrl" TEXT;
