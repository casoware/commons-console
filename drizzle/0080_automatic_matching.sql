CREATE TABLE "bank_matching" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"ran_at" timestamp with time zone,
	"records_from" date,
	"seen" text,
	CONSTRAINT "bank_matching_singleton" CHECK ("bank_matching"."singleton")
);
--> statement-breakpoint
ALTER TABLE "bank_match" ALTER COLUMN "actor_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entry" ALTER COLUMN "actor_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_match" ADD COLUMN "automatic" text;--> statement-breakpoint
ALTER TABLE "bank_match" ADD COLUMN "undone" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD COLUMN "automatic" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_author" CHECK (("bank_match"."actor_id" is null) = ("bank_match"."automatic" is not null));--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_author" CHECK ("journal_entry"."actor_id" is not null or "journal_entry"."source_type" = 'bank-line');--> statement-breakpoint
-- Hand-written block: everything from here to the end of the file.
-- Nobody noted so far why a match ended. People keep those lines and entries.
UPDATE "bank_match" SET "undone" = true WHERE "released_at" IS NOT NULL;
