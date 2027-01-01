CREATE TABLE "person_merge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"survivor_id" uuid NOT NULL,
	"merged_id" uuid NOT NULL,
	"name" text NOT NULL,
	"reason" text NOT NULL,
	"moved" jsonb NOT NULL,
	"kept" jsonb,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"position" integer GENERATED ALWAYS AS IDENTITY (sequence name "person_merge_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"undone_at" timestamp with time zone,
	"undone_by" text,
	"undone_office_id" uuid,
	"undo_reason" text,
	CONSTRAINT "person_merge_two" CHECK ("person_merge"."survivor_id"<>"person_merge"."merged_id"),
	CONSTRAINT "person_merge_undone" CHECK (num_nonnulls("person_merge"."undone_at","person_merge"."undone_by","person_merge"."undo_reason") in (0,3))
);
--> statement-breakpoint
ALTER TABLE "form_submission" DROP CONSTRAINT "submission_route";--> statement-breakpoint
ALTER TABLE "publication" DROP CONSTRAINT "publication_route";--> statement-breakpoint
DROP INDEX "notice_delivery_once";--> statement-breakpoint
ALTER TABLE "session_office" ALTER COLUMN "office_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "notice_delivery" ADD COLUMN "former_person_id" uuid;--> statement-breakpoint
ALTER TABLE "form_event" ADD COLUMN "route_office_id" uuid;--> statement-breakpoint
ALTER TABLE "form_event" ADD COLUMN "route_everyone" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "route_office_id" uuid;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "route_everyone" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "handler_id" text;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "handled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "route_office_id" uuid;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "route_everyone" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_survivor_id_person_id_fk" FOREIGN KEY ("survivor_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_undone_by_user_id_fk" FOREIGN KEY ("undone_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_undone_office_id_office_id_fk" FOREIGN KEY ("undone_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "person_merge_survivor" ON "person_merge" USING btree ("survivor_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "person_merge_once" ON "person_merge" USING btree ("merged_id") WHERE "person_merge"."undone_at" is null;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_route_office_id_office_id_fk" FOREIGN KEY ("route_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_route_office_id_office_id_fk" FOREIGN KEY ("route_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_handler_id_user_id_fk" FOREIGN KEY ("handler_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_route_office_id_office_id_fk" FOREIGN KEY ("route_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submission_office_idx" ON "form_submission" USING btree ("route_office_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "notice_delivery_once" ON "notice_delivery" USING btree ("notice_id","person_id") WHERE "notice_delivery"."former_person_id" is null;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "submission_handler" CHECK (("form_submission"."handler_id" is null)=("form_submission"."handled_at" is null));--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "submission_route" CHECK (num_nonnulls("form_submission"."reviewer_id","form_submission"."mailbox_id","form_submission"."route_office_id")+"form_submission"."route_everyone"::int<=1);--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_route" CHECK (num_nonnulls("publication"."reviewer_id","publication"."mailbox_id","publication"."route_office_id")+"publication"."route_everyone"::int<=1);--> statement-breakpoint
-- Hand-written from here. Add it again after generating this file anew.
-- An open session that acted for one office acts for every office the person
-- holds, like a new one. One office can still be chosen.
UPDATE "session_office" SET "office_id" = NULL;
--> statement-breakpoint
-- A posted line never changes, except that it names the record of its payer
-- that stays when two records of one person are merged. Only the transaction
-- that records the merge, or the one that undoes it, may do that.
CREATE FUNCTION journal_line_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'payer_id' = to_jsonb(OLD) - 'payer_id' AND EXISTS (
  SELECT 1 FROM person_merge m
  WHERE (m.undone_at IS NULL AND m.created_at = transaction_timestamp()
    AND m.merged_id = OLD.payer_id AND m.survivor_id = NEW.payer_id)
   OR (m.undone_at = transaction_timestamp()
    AND m.survivor_id = OLD.payer_id AND m.merged_id = NEW.payer_id
    AND m.moved->'journal_line.payer_id' ? OLD.id::text)
 ) THEN
  RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Posted journal records cannot be changed';
END;
$$;
--> statement-breakpoint
DROP TRIGGER journal_line_immutable ON journal_line;
--> statement-breakpoint
CREATE TRIGGER journal_line_immutable BEFORE UPDATE OR DELETE ON journal_line
 FOR EACH ROW EXECUTE FUNCTION journal_line_immutable();
--> statement-breakpoint
-- Recording a sale shows the balance of the seller, so the example for a
-- secretary needs to see the accounts. One that was edited stays as it is.
UPDATE "office_preset" SET "actions" = array_append("actions", 'accounting.view'), "revision" = "revision" + 1, "updated_at" = now()
WHERE "name" = 'Secretary' AND "revision" = 1 AND NOT 'accounting.view' = ANY("actions");
--> statement-breakpoint
-- The starting point for a small board on which every director does everything.
-- Counting and certifying a vote are left out, as in every preset.
INSERT INTO "office_preset" ("name", "kind", "actions") VALUES
 ('Board member', 'officer', string_to_array('accounting.approve accounting.correct accounting.export accounting.post accounting.publish accounting.send accounting.view announcements.manage announcements.policy announcements.publish announcements.send checklists.manage checklists.work closings.prepare closings.release closings.verify correspondence.manage correspondence.view custody.export documents.correct documents.export documents.publish documents.view forms.assign forms.decide forms.export forms.manage forms.review forms.submit mailbox.export mailbox.manage mailbox.reply mailbox.send mailbox.view matters.manage matters.view meetings.approve meetings.manage meetings.view migration.manage payables.draft payables.pay payables.view properties.approve properties.correct properties.invite properties.transfer properties.view site.publish vendors.approve vendors.correct vendors.private vendors.view voting.approve voting.manage voting.observe voting.register', ' '))
ON CONFLICT DO NOTHING;
