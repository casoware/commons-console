CREATE TABLE "bank_match" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"recorded" text,
	"released_at" timestamp with time zone,
	CONSTRAINT "bank_match_position" CHECK ("bank_match"."position">0 and ("bank_match"."recorded" is null or "bank_match"."position"=1)),
	CONSTRAINT "bank_match_recorded" CHECK ("bank_match"."recorded" in ('fee','interest','transfer','other'))
);
--> statement-breakpoint
ALTER TABLE "document" DROP CONSTRAINT "document_evidence";--> statement-breakpoint
DROP INDEX "active_statement";--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ALTER COLUMN "import_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "decided_by" text;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD COLUMN "evidence_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_line_id_journal_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."journal_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_match_line" ON "bank_match" USING btree ("line_id") WHERE "bank_match"."released_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_match_transaction" ON "bank_match" USING btree ("transaction_id","position") WHERE "bank_match"."released_at" is null;--> statement-breakpoint
CREATE INDEX "bank_match_history" ON "bank_match" USING btree ("transaction_id");--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reconciled_statement" ON "bank_reconciliation" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX "reconciled_evidence" ON "bank_reconciliation" USING btree ("evidence_id");--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_line_excluded" CHECK ("bank_transaction"."resolution"<>'excluded' or "bank_transaction"."reason" is not null);--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_evidence" CHECK ("document"."evidence" is null or ("document"."evidence" in ('recovery','property','journal','statement','invoice','proxy','contact','task') and "document"."office_id" is null));--> statement-breakpoint
-- Hand-written block: everything from here to the end of the file.
-- Keep the matches of completed reconciliations, so that reopening one finds them.
INSERT INTO "bank_match" ("transaction_id","line_id","position","actor_id","office_id","created_at")
SELECT (m.value->>'transactionId')::uuid, l.value::uuid, l.position::integer, r."actor_id", r."office_id", r."created_at"
FROM "bank_reconciliation" r
CROSS JOIN LATERAL jsonb_array_elements(r."statement"->'matches') m
CROSS JOIN LATERAL jsonb_array_elements_text(m.value->'lineIds') WITH ORDINALITY l(value, position)
WHERE r."reopened_at" IS NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Reversing an entry that was posted from a bank line frees the line again,
-- unless a completed reconciliation relies on it.
CREATE FUNCTION release_bank_match() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 linked uuid[];
BEGIN
 SELECT array_agg(m.transaction_id) INTO linked
 FROM bank_match m JOIN journal_line l ON l.id = m.line_id
 WHERE l.entry_id = NEW.reversal_of AND m.released_at IS NULL
 HAVING bool_or(m.recorded IS NOT NULL);
 IF linked IS NULL OR EXISTS (
  SELECT 1 FROM bank_reconciliation r
  CROSS JOIN LATERAL jsonb_array_elements(r.statement->'matches') m
  WHERE r.reopened_at IS NULL AND (m->>'transactionId')::uuid = ANY(linked)
 ) THEN
  RETURN NULL;
 END IF;
 UPDATE bank_match m SET released_at = now()
 FROM journal_line l
 WHERE l.id = m.line_id AND l.entry_id = NEW.reversal_of AND m.released_at IS NULL;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_release_bank AFTER INSERT ON journal_entry
 FOR EACH ROW WHEN (NEW.reversal_of IS NOT NULL) EXECUTE FUNCTION release_bank_match();
