CREATE TABLE "fiscal_period" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"year_end" date NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	CONSTRAINT "fiscal_period_range" CHECK ("fiscal_period"."starts_on" <= "fiscal_period"."ends_on" and "fiscal_period"."ends_on" <= "fiscal_period"."year_end")
);
--> statement-breakpoint
CREATE TABLE "fund" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "fund_code_unique" UNIQUE("code"),
	CONSTRAINT "fund_kind" CHECK ("fund"."kind" in ('operating','reserve','restricted'))
);
--> statement-breakpoint
CREATE TABLE "journal_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"line_count" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"kind" text NOT NULL,
	"currency" text NOT NULL,
	"period_id" uuid NOT NULL,
	"accounting_date" date NOT NULL,
	"service_date" date,
	"payment_date" date,
	"import_date" date,
	"reference" text NOT NULL,
	"memo" text,
	"evidence_version_id" uuid,
	"reversal_of" uuid,
	"recurring_from" uuid,
	"frequency" text,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_line_count" CHECK ("journal_entry"."line_count" between 2 and 500),
	CONSTRAINT "journal_usd" CHECK ("journal_entry"."currency" = 'USD'),
	CONSTRAINT "journal_reversal_kind" CHECK (("journal_entry"."kind" = 'reversal') = ("journal_entry"."reversal_of" is not null)),
	CONSTRAINT "journal_frequency" CHECK (("journal_entry"."kind" = 'recurring') = ("journal_entry"."frequency" is not null))
);
--> statement-breakpoint
CREATE TABLE "journal_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"fund_id" uuid NOT NULL,
	"fund_code" text NOT NULL,
	"fund_name" text NOT NULL,
	"account_id" uuid NOT NULL,
	"account_code" text NOT NULL,
	"account_name" text NOT NULL,
	"purpose" text,
	"side" text NOT NULL,
	"cents" bigint NOT NULL,
	"property_id" uuid,
	"payer_id" uuid,
	"vendor_id" uuid,
	"memo" text,
	CONSTRAINT "journal_side" CHECK ("journal_line"."side" in ('debit','credit')),
	CONSTRAINT "journal_cents" CHECK ("journal_line"."cents" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "ledger_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "ledger_account_code_unique" UNIQUE("code"),
	CONSTRAINT "ledger_account_kind" CHECK ("ledger_account"."kind" in ('asset','liability','equity','income','expense'))
);
--> statement-breakpoint
CREATE TABLE "posting_mapping" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fund_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"account_id" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "posting_mapping_purpose" CHECK ("posting_mapping"."purpose" in ('cash','undeposited','receivables','clearing','payables','unapplied','balance','assessments','lateFees','processorFees'))
);
--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_period_id_fiscal_period_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."fiscal_period"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_evidence_version_id_document_version_id_fk" FOREIGN KEY ("evidence_version_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_reversal_of_journal_entry_id_fk" FOREIGN KEY ("reversal_of") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_recurring_from_journal_entry_id_fk" FOREIGN KEY ("recurring_from") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_mapping" ADD CONSTRAINT "posting_mapping_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_mapping" ADD CONSTRAINT "posting_mapping_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_period_start" ON "fiscal_period" USING btree ("starts_on");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_source" ON "journal_entry" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_reversal" ON "journal_entry" USING btree ("reversal_of");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_occurrence" ON "journal_entry" USING btree ("recurring_from","accounting_date");--> statement-breakpoint
CREATE INDEX "journal_period" ON "journal_entry" USING btree ("period_id");--> statement-breakpoint
CREATE INDEX "journal_date" ON "journal_entry" USING btree ("accounting_date","id");--> statement-breakpoint
CREATE INDEX "journal_actor" ON "journal_entry" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "journal_office" ON "journal_entry" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "journal_evidence" ON "journal_entry" USING btree ("evidence_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_line_position" ON "journal_line" USING btree ("entry_id","position");--> statement-breakpoint
CREATE INDEX "journal_line_fund" ON "journal_line" USING btree ("fund_id","account_id");--> statement-breakpoint
CREATE INDEX "journal_line_account" ON "journal_line" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "journal_line_receivable" ON "journal_line" USING btree ("property_id","payer_id");--> statement-breakpoint
CREATE INDEX "journal_line_payer" ON "journal_line" USING btree ("payer_id");--> statement-breakpoint
CREATE INDEX "journal_line_vendor" ON "journal_line" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "posting_mapping_fund_purpose" ON "posting_mapping" USING btree ("fund_id","purpose");--> statement-breakpoint
CREATE INDEX "posting_mapping_account" ON "posting_mapping" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE fiscal_period ADD CONSTRAINT fiscal_period_disjoint
 EXCLUDE USING gist (daterange(starts_on, ends_on, '[]') WITH &&);
--> statement-breakpoint
CREATE FUNCTION journal_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Posted journal records cannot be changed';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_immutable BEFORE UPDATE OR DELETE ON journal_entry
 FOR EACH ROW EXECUTE FUNCTION journal_immutable();
--> statement-breakpoint
CREATE TRIGGER journal_line_immutable BEFORE UPDATE OR DELETE ON journal_line
 FOR EACH ROW EXECUTE FUNCTION journal_immutable();
--> statement-breakpoint
-- Unique positions limited to the declared count prevent additional lines after commit.
CREATE FUNCTION journal_check_position() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT FROM journal_entry WHERE id = NEW.entry_id AND NEW.position BETWEEN 1 AND line_count) THEN
  RAISE EXCEPTION 'Invalid journal line position';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_position BEFORE INSERT ON journal_line
 FOR EACH ROW EXECUTE FUNCTION journal_check_position();
--> statement-breakpoint
CREATE FUNCTION journal_check_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (SELECT count(*) FROM journal_line WHERE entry_id = NEW.id) <> NEW.line_count OR EXISTS (
  SELECT FROM journal_line WHERE entry_id = NEW.id GROUP BY fund_id
  HAVING sum(CASE WHEN side = 'debit' THEN cents ELSE -cents END) <> 0
 ) THEN
  RAISE EXCEPTION 'Incomplete or unbalanced journal';
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_balanced AFTER INSERT ON journal_entry
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_check_balance();
