-- Additive nullable WhatsApp group / community channel invite link for confirmed participants.
ALTER TABLE "tournaments" ADD COLUMN "whatsappGroupUrl" VARCHAR(300);
ALTER TABLE "event_campaigns" ADD COLUMN "whatsappGroupUrl" VARCHAR(300);
