CREATE TABLE "processor_fee" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"line_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"cents" bigint NOT NULL,
	CONSTRAINT "processor_fee_cents" CHECK ("processor_fee"."cents" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "office_preset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"actions" text[] NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "office_preset_kind" CHECK ("office_preset"."kind" in ('officer','committee')),
	CONSTRAINT "office_preset_actions" CHECK (cardinality("office_preset"."actions")>0)
);
--> statement-breakpoint
ALTER TABLE "property_relationship" DROP CONSTRAINT "relationship_dates";--> statement-breakpoint
ALTER TABLE "archive_record" ADD COLUMN "fee_cents" bigint;--> statement-breakpoint
ALTER TABLE "processor_fee" ADD CONSTRAINT "processor_fee_line_id_journal_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."journal_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_fee" ADD CONSTRAINT "processor_fee_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "processor_fee_line" ON "processor_fee" USING btree ("line_id","entry_id");--> statement-breakpoint
CREATE INDEX "processor_fee_entry" ON "processor_fee" USING btree ("entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "office_preset_name" ON "office_preset" USING btree (lower("name"));--> statement-breakpoint
ALTER TABLE "property_relationship" ADD CONSTRAINT "relationship_dates" CHECK ("property_relationship"."ends_on" is null or "property_relationship"."ends_on" > "property_relationship"."starts_on" or ("property_relationship"."role"='owner' and "property_relationship"."ends_on" = "property_relationship"."starts_on"));--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_fee" CHECK ("archive_record"."fee_cents">=0);--> statement-breakpoint
-- Hand-written from here. Add it again after generating this file anew.
-- A fee link says which deposit an expense belongs to. Like the journal, it is
-- corrected by reversing the entry, never by changing the link.
CREATE TRIGGER processor_fee_immutable BEFORE UPDATE OR DELETE ON processor_fee
 FOR EACH ROW EXECUTE FUNCTION journal_immutable();
--> statement-breakpoint
-- A processing fee posted from a bank line shares that line with the deposits
-- it explains. Reversing the fee frees the whole bank line, not the fee alone.
CREATE OR REPLACE FUNCTION release_bank_match() RETURNS trigger LANGUAGE plpgsql AS $$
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
 UPDATE bank_match SET released_at = now()
 WHERE transaction_id = ANY(linked) AND released_at IS NULL;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Starting points for the rights of an office. Nobody holds anything by them
-- until an administrator reviews and applies one, and each can be changed.
INSERT INTO "office_preset" ("name", "kind", "actions") VALUES
 ('President', 'officer', string_to_array('accounting.approve accounting.view announcements.manage announcements.publish checklists.manage checklists.work correspondence.view documents.correct documents.publish documents.view forms.decide forms.review mailbox.reply mailbox.send mailbox.view matters.manage matters.view meetings.approve meetings.manage meetings.view payables.view properties.view vendors.approve vendors.view voting.approve voting.observe', ' ')),
 ('Vice president', 'officer', string_to_array('accounting.view checklists.work correspondence.view documents.view forms.review mailbox.reply mailbox.view matters.view meetings.approve meetings.view payables.view properties.view vendors.view voting.observe', ' ')),
 ('Secretary', 'officer', string_to_array('announcements.manage announcements.publish announcements.send checklists.manage checklists.work correspondence.manage correspondence.view custody.export documents.correct documents.export documents.publish documents.view forms.assign forms.manage forms.review mailbox.reply mailbox.send mailbox.view matters.view meetings.manage meetings.view properties.approve properties.correct properties.invite properties.transfer properties.view site.publish voting.manage voting.register', ' ')),
 ('Treasurer', 'officer', string_to_array('accounting.correct accounting.export accounting.post accounting.publish accounting.send accounting.view checklists.work closings.prepare correspondence.view documents.correct documents.view forms.review mailbox.reply mailbox.send mailbox.view matters.view meetings.view payables.draft payables.pay payables.view properties.view vendors.correct vendors.private vendors.view', ' ')),
 ('Director at large', 'officer', string_to_array('accounting.view checklists.work documents.view matters.view meetings.view payables.view properties.view vendors.view voting.observe', ' ')),
 ('Manager', 'officer', string_to_array('accounting.view announcements.manage checklists.manage checklists.work closings.prepare closings.verify correspondence.manage correspondence.view documents.correct documents.view forms.assign forms.review mailbox.reply mailbox.send mailbox.view meetings.manage meetings.view payables.draft payables.view properties.correct properties.invite properties.view vendors.correct vendors.view', ' ')),
 ('Committee member', 'committee', string_to_array('checklists.work documents.view forms.review meetings.view', ' '));
