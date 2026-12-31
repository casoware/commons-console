CREATE TABLE "correspondence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid,
	"property_id" uuid,
	"person_id" uuid,
	"submission_id" uuid,
	"vendor_id" uuid,
	"payable_id" uuid,
	"invoice_id" uuid,
	"resolution_id" uuid,
	"entry_id" uuid,
	"channel" text NOT NULL,
	"evidence_id" uuid,
	"occurred" date,
	"direction" text,
	"contact" text,
	"summary" text,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text,
	"reason" text,
	CONSTRAINT "correspondence_target" CHECK (num_nonnulls("correspondence"."person_id","correspondence"."property_id","correspondence"."submission_id","correspondence"."vendor_id","correspondence"."payable_id","correspondence"."invoice_id","correspondence"."resolution_id","correspondence"."entry_id")=1),
	CONSTRAINT "correspondence_channel" CHECK (("correspondence"."channel"='email' and "correspondence"."thread_id" is not null and num_nonnulls("correspondence"."evidence_id","correspondence"."occurred","correspondence"."direction","correspondence"."contact","correspondence"."summary")=0) or ("correspondence"."channel" in ('telephone','postal') and "correspondence"."thread_id" is null and num_nonnulls("correspondence"."occurred","correspondence"."direction","correspondence"."contact","correspondence"."summary")=4)),
	CONSTRAINT "correspondence_withdrawn" CHECK (num_nonnulls("correspondence"."withdrawn_at","correspondence"."withdrawn_by","correspondence"."reason") in (0,3))
);
--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_payable_id_payable_id_fk" FOREIGN KEY ("payable_id") REFERENCES "public"."payable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_resolution_id_meeting_resolution_id_fk" FOREIGN KEY ("resolution_id") REFERENCES "public"."meeting_resolution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_withdrawn_by_user_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "correspondence_thread" ON "correspondence" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "correspondence_evidence" ON "correspondence" USING btree ("evidence_id");--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_property" ON "correspondence" USING btree ("property_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_person" ON "correspondence" USING btree ("person_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_submission" ON "correspondence" USING btree ("submission_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_vendor" ON "correspondence" USING btree ("vendor_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_payable" ON "correspondence" USING btree ("payable_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_invoice" ON "correspondence" USING btree ("invoice_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_resolution" ON "correspondence" USING btree ("resolution_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_entry" ON "correspondence" USING btree ("entry_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;