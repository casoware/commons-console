CREATE TABLE "financial_close" (
	"id" uuid PRIMARY KEY NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"digest" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reopened_at" timestamp with time zone,
	"reopened_by" text,
	"reason" text,
	"kind" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"published_at" timestamp with time zone,
	"published_by" text,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "financial_period" CHECK ("financial_close"."kind" in ('month','year') and "financial_close"."starts_on"<="financial_close"."ends_on" and ("financial_close"."published_at" is null or "financial_close"."approved_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "bank_reconciliation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"digest" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reopened_at" timestamp with time zone,
	"reopened_by" text,
	"reason" text,
	"bank_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"statement" jsonb NOT NULL,
	"snapshot" jsonb NOT NULL,
	CONSTRAINT "reconciled_range" CHECK ("bank_reconciliation"."starts_on"<="bank_reconciliation"."ends_on")
);
--> statement-breakpoint
ALTER TABLE "access_grant" DROP CONSTRAINT "access_readonly";--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_reopened_by_user_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_reopened_by_user_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_import_id_statement_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."statement_import"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "active_close" ON "financial_close" USING btree ("kind","ends_on") WHERE "financial_close"."reopened_at" is null;--> statement-breakpoint
CREATE INDEX "reconciled_bank" ON "bank_reconciliation" USING btree ("bank_id","ends_on");--> statement-breakpoint
CREATE UNIQUE INDEX "active_statement" ON "bank_reconciliation" USING btree ("import_id") WHERE "bank_reconciliation"."reopened_at" is null;--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_readonly" CHECK ("access_grant"."role"!='accountant' or "access_grant"."action" in ('accounting.view','accounting.export','vendors.view','payables.view'));
--> statement-breakpoint
-- Serialize direct and imported postings with the same lock used by financial close.
CREATE FUNCTION guard_financial_close() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM association WHERE singleton FOR SHARE;
 IF EXISTS (
    SELECT 1 FROM financial_close
    WHERE reopened_at IS NULL AND NEW.accounting_date BETWEEN starts_on AND ends_on
 ) THEN
    RAISE EXCEPTION 'Reopen the closed financial period before posting';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_closed_period BEFORE INSERT ON journal_entry
 FOR EACH ROW EXECUTE FUNCTION guard_financial_close();
