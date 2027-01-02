CREATE TABLE "record_reference" (
	"record_id" text PRIMARY KEY NOT NULL,
	"reference" text NOT NULL,
	CONSTRAINT "record_reference_reference_unique" UNIQUE("reference"),
	CONSTRAINT "record_reference_form" CHECK ("record_reference"."reference" ~ '^[A-Z]{2,5}-([A-Z][2-9A-Z]{4}|[0-9]{5,})$')
);--> statement-breakpoint
-- ---- Written by hand ----
-- Hand-written from here to the end of the file.
-- Gives a record its reference: the kind, a hyphen and five characters that come from the ID of the
-- record. The first is a letter, so that no code reads like a number. There are no vowels and no
-- characters that are easily taken for others. If another record has the code, the next one that the
-- ID gives is taken. An invoice is called by its number.
CREATE FUNCTION give_reference(kind text, record text, numbered bigint DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
	letters constant text := 'BCDFGHJKMNPQRSTVWXZ';
	signs constant text := '23456789BCDFGHJKMNPQRSTVWXZ';
	attempt integer := 0;
	rest bigint;
	code text;
BEGIN
	IF numbered IS NOT NULL THEN
		INSERT INTO "public"."record_reference" ("record_id","reference")
			VALUES (record, kind || '-' || lpad(numbered::text, greatest(5, length(numbered::text)), '0')) ON CONFLICT ("record_id") DO NOTHING;
		RETURN;
	END IF;
	LOOP
		rest := ('x' || substr(md5(record || '/' || attempt), 1, 15))::bit(60)::bigint;
		code := substr(letters, (rest % 19)::integer + 1, 1);
		rest := rest / 19;
		FOR place IN 1..4 LOOP
			code := code || substr(signs, (rest % 27)::integer + 1, 1);
			rest := rest / 27;
		END LOOP;
		INSERT INTO "public"."record_reference" ("record_id","reference") VALUES (record, kind || '-' || code) ON CONFLICT DO NOTHING;
		EXIT WHEN FOUND OR EXISTS(SELECT 1 FROM "public"."record_reference" r WHERE r."record_id"=record);
		attempt := attempt + 1;
	END LOOP;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION give_record_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_TABLE_NAME = 'invoice' THEN
		PERFORM "public".give_reference(TG_ARGV[0], NEW."id"::text, NEW."number");
	ELSIF TG_TABLE_NAME = 'publication' THEN
		-- All versions of a form or post have one.
		PERFORM "public".give_reference(CASE NEW."section" WHEN 'form' THEN 'FORM' ELSE 'POST' END, NEW."family_id"::text);
	ELSE
		PERFORM "public".give_reference(TG_ARGV[0], NEW."id"::text);
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "property_reference" AFTER INSERT ON "property" FOR EACH ROW EXECUTE FUNCTION give_record_reference('HOME');
--> statement-breakpoint
CREATE TRIGGER "person_reference" AFTER INSERT ON "person" FOR EACH ROW EXECUTE FUNCTION give_record_reference('PER');
--> statement-breakpoint
CREATE TRIGGER "matter_reference" AFTER INSERT ON "matter" FOR EACH ROW EXECUTE FUNCTION give_record_reference('MAT');
--> statement-breakpoint
CREATE TRIGGER "mail_thread_reference" AFTER INSERT ON "mail_thread" FOR EACH ROW EXECUTE FUNCTION give_record_reference('MAIL');
--> statement-breakpoint
CREATE TRIGGER "form_submission_reference" AFTER INSERT ON "form_submission" FOR EACH ROW EXECUTE FUNCTION give_record_reference('REQ');
--> statement-breakpoint
-- A submission that is held back keeps its ID when it is let through, and its sender has the reference.
CREATE TRIGGER "form_quarantine_reference" AFTER INSERT ON "form_quarantine" FOR EACH ROW EXECUTE FUNCTION give_record_reference('REQ');
--> statement-breakpoint
CREATE TRIGGER "publication_reference" AFTER INSERT ON "publication" FOR EACH ROW EXECUTE FUNCTION give_record_reference();
--> statement-breakpoint
CREATE TRIGGER "announcement_reference" AFTER INSERT ON "announcement" FOR EACH ROW EXECUTE FUNCTION give_record_reference('NEWS');
--> statement-breakpoint
CREATE TRIGGER "meeting_reference" AFTER INSERT ON "meeting" FOR EACH ROW EXECUTE FUNCTION give_record_reference('MTG');
--> statement-breakpoint
CREATE TRIGGER "meeting_resolution_reference" AFTER INSERT ON "meeting_resolution" FOR EACH ROW EXECUTE FUNCTION give_record_reference('RES');
--> statement-breakpoint
CREATE TRIGGER "office_task_reference" AFTER INSERT ON "office_task" FOR EACH ROW EXECUTE FUNCTION give_record_reference('TASK');
--> statement-breakpoint
CREATE TRIGGER "vote_contest_reference" AFTER INSERT ON "vote_contest" FOR EACH ROW EXECUTE FUNCTION give_record_reference('VOTE');
--> statement-breakpoint
CREATE TRIGGER "vote_participation_reference" AFTER INSERT ON "vote_participation" FOR EACH ROW EXECUTE FUNCTION give_record_reference('SLIP');
--> statement-breakpoint
CREATE TRIGGER "voting_delegate_reference" AFTER INSERT ON "voting_delegate" FOR EACH ROW EXECUTE FUNCTION give_record_reference('PROXY');
--> statement-breakpoint
CREATE TRIGGER "invoice_reference" AFTER INSERT ON "invoice" FOR EACH ROW EXECUTE FUNCTION give_record_reference('INV');
--> statement-breakpoint
CREATE TRIGGER "billing_receipt_reference" AFTER INSERT ON "billing_receipt" FOR EACH ROW EXECUTE FUNCTION give_record_reference('PAY');
--> statement-breakpoint
CREATE TRIGGER "deposit_batch_reference" AFTER INSERT ON "deposit_batch" FOR EACH ROW EXECUTE FUNCTION give_record_reference('DEP');
--> statement-breakpoint
CREATE TRIGGER "assessment_run_reference" AFTER INSERT ON "assessment_run" FOR EACH ROW EXECUTE FUNCTION give_record_reference('RUN');
--> statement-breakpoint
CREATE TRIGGER "vendor_reference" AFTER INSERT ON "vendor" FOR EACH ROW EXECUTE FUNCTION give_record_reference('VEN');
--> statement-breakpoint
CREATE TRIGGER "payable_reference" AFTER INSERT ON "payable" FOR EACH ROW EXECUTE FUNCTION give_record_reference('BILL');
--> statement-breakpoint
CREATE TRIGGER "vendor_bid_reference" AFTER INSERT ON "vendor_bid" FOR EACH ROW EXECUTE FUNCTION give_record_reference('BID');
--> statement-breakpoint
CREATE TRIGGER "vendor_record_reference" AFTER INSERT ON "vendor_record" FOR EACH ROW EXECUTE FUNCTION give_record_reference('SVC');
--> statement-breakpoint
CREATE TRIGGER "journal_entry_reference" AFTER INSERT ON "journal_entry" FOR EACH ROW EXECUTE FUNCTION give_record_reference('JE');
--> statement-breakpoint
CREATE TRIGGER "bank_transaction_reference" AFTER INSERT ON "bank_transaction" FOR EACH ROW EXECUTE FUNCTION give_record_reference('LINE');
--> statement-breakpoint
CREATE TRIGGER "bank_account_reference" AFTER INSERT ON "bank_account" FOR EACH ROW EXECUTE FUNCTION give_record_reference('BANK');
--> statement-breakpoint
CREATE TRIGGER "fund_reference" AFTER INSERT ON "fund" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FUND');
--> statement-breakpoint
CREATE TRIGGER "ledger_account_reference" AFTER INSERT ON "ledger_account" FOR EACH ROW EXECUTE FUNCTION give_record_reference('ACCT');
--> statement-breakpoint
CREATE TRIGGER "financial_close_reference" AFTER INSERT ON "financial_close" FOR EACH ROW EXECUTE FUNCTION give_record_reference('CLOSE');
--> statement-breakpoint
CREATE TRIGGER "bank_reconciliation_reference" AFTER INSERT ON "bank_reconciliation" FOR EACH ROW EXECUTE FUNCTION give_record_reference('REC');
--> statement-breakpoint
CREATE TRIGGER "office_reference" AFTER INSERT ON "office" FOR EACH ROW EXECUTE FUNCTION give_record_reference('OFF');
--> statement-breakpoint
CREATE TRIGGER "user_reference" AFTER INSERT ON "user" FOR EACH ROW EXECUTE FUNCTION give_record_reference('USER');
--> statement-breakpoint
CREATE TRIGGER "custody_package_reference" AFTER INSERT ON "custody_package" FOR EACH ROW EXECUTE FUNCTION give_record_reference('EXP');
--> statement-breakpoint
CREATE TRIGGER "migration_source_reference" AFTER INSERT ON "migration_source" FOR EACH ROW EXECUTE FUNCTION give_record_reference('SRC');
--> statement-breakpoint
CREATE TRIGGER "migration_run_reference" AFTER INSERT ON "migration_run" FOR EACH ROW EXECUTE FUNCTION give_record_reference('IMP');
--> statement-breakpoint
CREATE TRIGGER "archive_record_reference" AFTER INSERT ON "archive_record" FOR EACH ROW EXECUTE FUNCTION give_record_reference('ARC');
--> statement-breakpoint
CREATE TRIGGER "document_version_reference" AFTER INSERT ON "document_version" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "mail_attachment_reference" AFTER INSERT ON "mail_attachment" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "vendor_record_file_reference" AFTER INSERT ON "vendor_record_file" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "payable_evidence_reference" AFTER INSERT ON "payable_evidence" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "submission_file_reference" AFTER INSERT ON "submission_file" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "statement_import_reference" AFTER INSERT ON "statement_import" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "site_image_reference" AFTER INSERT ON "site_image" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
-- What is there already, in the order of the IDs, so that the same records get the same references.
SELECT give_reference('HOME', r."id"::text) FROM (SELECT "id" FROM "property" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('PER', r."id"::text) FROM (SELECT "id" FROM "person" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('MAT', r."id"::text) FROM (SELECT "id" FROM "matter" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('MAIL', r."id"::text) FROM (SELECT "id" FROM "mail_thread" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('REQ', r."id"::text) FROM (SELECT "id" FROM "form_submission" UNION ALL SELECT "id" FROM "form_quarantine" ORDER BY 1) r;
--> statement-breakpoint
SELECT give_reference(CASE r."section" WHEN 'form' THEN 'FORM' ELSE 'POST' END, r."family_id"::text) FROM (SELECT "section","family_id" FROM "publication" ORDER BY "family_id","revision") r;
--> statement-breakpoint
SELECT give_reference('NEWS', r."id"::text) FROM (SELECT "id" FROM "announcement" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('MTG', r."id"::text) FROM (SELECT "id" FROM "meeting" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('RES', r."id"::text) FROM (SELECT "id" FROM "meeting_resolution" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('TASK', r."id"::text) FROM (SELECT "id" FROM "office_task" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('VOTE', r."id"::text) FROM (SELECT "id" FROM "vote_contest" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('SLIP', r."id"::text) FROM (SELECT "id" FROM "vote_participation" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('PROXY', r."id"::text) FROM (SELECT "id" FROM "voting_delegate" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('INV', r."id"::text, r."number") FROM (SELECT "id","number" FROM "invoice" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('PAY', r."id"::text) FROM (SELECT "id" FROM "billing_receipt" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('DEP', r."id"::text) FROM (SELECT "id" FROM "deposit_batch" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('RUN', r."id"::text) FROM (SELECT "id" FROM "assessment_run" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('VEN', r."id"::text) FROM (SELECT "id" FROM "vendor" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('BILL', r."id"::text) FROM (SELECT "id" FROM "payable" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('BID', r."id"::text) FROM (SELECT "id" FROM "vendor_bid" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('SVC', r."id"::text) FROM (SELECT "id" FROM "vendor_record" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('JE', r."id"::text) FROM (SELECT "id" FROM "journal_entry" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('LINE', r."id"::text) FROM (SELECT "id" FROM "bank_transaction" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('BANK', r."id"::text) FROM (SELECT "id" FROM "bank_account" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('FUND', r."id"::text) FROM (SELECT "id" FROM "fund" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('ACCT', r."id"::text) FROM (SELECT "id" FROM "ledger_account" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('CLOSE', r."id"::text) FROM (SELECT "id" FROM "financial_close" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('REC', r."id"::text) FROM (SELECT "id" FROM "bank_reconciliation" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('OFF', r."id"::text) FROM (SELECT "id" FROM "office" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('USER', r."id"::text) FROM (SELECT "id" FROM "user" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('EXP', r."id"::text) FROM (SELECT "id" FROM "custody_package" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('SRC', r."id"::text) FROM (SELECT "id" FROM "migration_source" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('IMP', r."id"::text) FROM (SELECT "id" FROM "migration_run" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('ARC', r."id"::text) FROM (SELECT "id" FROM "archive_record" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('FILE', r."id"::text) FROM (SELECT "id" FROM "document_version" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('FILE', r."id"::text) FROM (SELECT "id" FROM "mail_attachment" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('FILE', r."id"::text) FROM (SELECT "id" FROM "vendor_record_file" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('FILE', r."id"::text) FROM (SELECT "id" FROM "payable_evidence" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('FILE', r."id"::text) FROM (SELECT "id" FROM "submission_file" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('FILE', r."id"::text) FROM (SELECT "id" FROM "statement_import" ORDER BY "id") r;
--> statement-breakpoint
SELECT give_reference('FILE', r."id"::text) FROM (SELECT "id" FROM "site_image" ORDER BY "id") r;
