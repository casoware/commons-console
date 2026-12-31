CREATE TABLE "bank_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"zero_opening_on" date,
	CONSTRAINT "bank_account_account_id_unique" UNIQUE("account_id"),
	CONSTRAINT "bank_kind" CHECK ("bank_account"."kind" in ('checking','savings'))
);
--> statement-breakpoint
CREATE TABLE "bank_feed" (
	"singleton" boolean DEFAULT true NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"encrypted" text NOT NULL,
	"mapped" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"daily" boolean DEFAULT false NOT NULL,
	"started_on" date NOT NULL,
	"through" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"failure" text,
	"lease_id" uuid,
	"leased_until" timestamp with time zone,
	CONSTRAINT "bank_feed_singleton_unique" UNIQUE("singleton"),
	CONSTRAINT "feed_singleton" CHECK ("bank_feed"."singleton")
);
--> statement-breakpoint
CREATE TABLE "bank_transaction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bank_id" uuid NOT NULL,
	"occurred_on" date NOT NULL,
	"cents" bigint NOT NULL,
	"description" text NOT NULL,
	"external_id" text,
	"pending" boolean NOT NULL,
	"candidate_id" uuid,
	"resolution" text
);
--> statement-breakpoint
CREATE TABLE "budget_revision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"year_end" date NOT NULL,
	"fund_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"cents" bigint NOT NULL,
	"reason" text NOT NULL,
	"copied_from" uuid,
	CONSTRAINT "budget_amount" CHECK ("budget_revision"."cents" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "clearance_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"line_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"cleared_on" date
);
--> statement-breakpoint
CREATE TABLE "statement_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bank_id" uuid NOT NULL,
	"format" text NOT NULL,
	"mapping" jsonb,
	"digest" text NOT NULL,
	"storage_key" text,
	"byte_count" integer NOT NULL,
	"row_count" integer NOT NULL,
	"total_cents" bigint NOT NULL,
	CONSTRAINT "statement_import_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "statement_private_source" CHECK (("statement_import"."format"='feed')=("statement_import"."storage_key" is null))
);
--> statement-breakpoint
CREATE TABLE "statement_row" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"import_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"outcome" text NOT NULL,
	"occurred_on" date NOT NULL,
	"cents" bigint NOT NULL,
	"description" text NOT NULL,
	"external_id" text,
	"pending" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_feed" ADD CONSTRAINT "bank_feed_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_feed" ADD CONSTRAINT "bank_feed_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_candidate_id_bank_transaction_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."bank_transaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_copied_from_budget_revision_id_fk" FOREIGN KEY ("copied_from") REFERENCES "public"."budget_revision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clearance_event" ADD CONSTRAINT "clearance_event_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clearance_event" ADD CONSTRAINT "clearance_event_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clearance_event" ADD CONSTRAINT "clearance_event_line_id_journal_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."journal_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_import" ADD CONSTRAINT "statement_import_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_import" ADD CONSTRAINT "statement_import_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_import" ADD CONSTRAINT "statement_import_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_row" ADD CONSTRAINT "statement_row_import_id_statement_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."statement_import"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_row" ADD CONSTRAINT "statement_row_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_transaction_date" ON "bank_transaction" USING btree ("bank_id","occurred_on");--> statement-breakpoint
CREATE INDEX "bank_transaction_id" ON "bank_transaction" USING btree ("bank_id","external_id");--> statement-breakpoint
CREATE INDEX "bank_candidate" ON "bank_transaction" USING btree ("candidate_id");--> statement-breakpoint
CREATE UNIQUE INDEX "budget_revision_number" ON "budget_revision" USING btree ("year_end","fund_id","account_id","revision");--> statement-breakpoint
CREATE INDEX "budget_fund_account" ON "budget_revision" USING btree ("fund_id","account_id");--> statement-breakpoint
CREATE INDEX "budget_account" ON "budget_revision" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clearance_revision" ON "clearance_event" USING btree ("line_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_source" ON "statement_import" USING btree ("bank_id","digest");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_row_number" ON "statement_row" USING btree ("import_id","row_number");--> statement-breakpoint
CREATE INDEX "statement_transaction" ON "statement_row" USING btree ("transaction_id");