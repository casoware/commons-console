CREATE TABLE "bank_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bank_id" uuid,
	"wording" text NOT NULL,
	"direction" text NOT NULL,
	"account_id" uuid NOT NULL,
	"fund_id" uuid NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "bank_rule_direction" CHECK ("bank_rule"."direction" in ('in','out')),
	CONSTRAINT "bank_rule_wording" CHECK (length("bank_rule"."wording") between 3 and 200)
);
--> statement-breakpoint
CREATE TABLE "reconciliation_draft" (
	"bank_id" uuid PRIMARY KEY NOT NULL,
	"statement" jsonb NOT NULL,
	"actor_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "association" DROP CONSTRAINT "association_fiscal";--> statement-breakpoint
-- Hand-written, before the columns take no empty value: where nobody set the
-- fiscal year, it is the calendar year.
UPDATE "association" SET "fiscal_end_month"=12,"fiscal_end_day"=31 WHERE "fiscal_end_month" IS NULL;--> statement-breakpoint
ALTER TABLE "association" ALTER COLUMN "fiscal_end_month" SET DEFAULT 12;--> statement-breakpoint
ALTER TABLE "association" ALTER COLUMN "fiscal_end_month" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "association" ALTER COLUMN "fiscal_end_day" SET DEFAULT 31;--> statement-breakpoint
ALTER TABLE "association" ALTER COLUMN "fiscal_end_day" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_feed" ADD COLUMN "requests" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "check_number" text;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "reference" text;--> statement-breakpoint
ALTER TABLE "statement_import" ADD COLUMN "month_ends" jsonb;--> statement-breakpoint
ALTER TABLE "statement_row" ADD COLUMN "check_number" text;--> statement-breakpoint
ALTER TABLE "statement_row" ADD COLUMN "reference" text;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_draft" ADD CONSTRAINT "reconciliation_draft_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_draft" ADD CONSTRAINT "reconciliation_draft_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_rule_bank" ON "bank_rule" USING btree ("bank_id");--> statement-breakpoint
CREATE INDEX "bank_rule_account" ON "bank_rule" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "bank_rule_fund" ON "bank_rule" USING btree ("fund_id");--> statement-breakpoint
ALTER TABLE "association" ADD CONSTRAINT "association_fiscal" CHECK (make_date(2001,"association"."fiscal_end_month","association"."fiscal_end_day") IS NOT NULL);--> statement-breakpoint
-- Hand-written from here.
-- Two fiscal periods never share a day, whoever adds them and at whatever moment.
ALTER TABLE "fiscal_period" ADD CONSTRAINT "fiscal_period_apart" EXCLUDE USING gist (daterange("starts_on","ends_on",'[]') WITH &&);
