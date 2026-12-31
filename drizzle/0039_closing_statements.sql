CREATE TABLE "closing_check" (
	"submission_id" uuid PRIMARY KEY NOT NULL,
	"property_id" uuid NOT NULL,
	"payer_id" uuid NOT NULL,
	"authority" text NOT NULL,
	"evidence_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "closing_statement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"as_of" date NOT NULL,
	"snapshot" jsonb NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"released_by" text,
	"released_office_id" uuid,
	CONSTRAINT "closing_release" CHECK (("closing_statement"."released_at" is null)=("closing_statement"."released_by" is null))
);
--> statement-breakpoint
CREATE TABLE "submission_invoice" (
	"submission_id" uuid PRIMARY KEY NOT NULL,
	"invoice_id" uuid NOT NULL,
	CONSTRAINT "submission_invoice_invoice_id_unique" UNIQUE("invoice_id")
);
--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "fee" jsonb;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_evidence_id_submission_file_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."submission_file"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_revoked_by_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_submission_id_closing_check_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."closing_check"("submission_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_released_office_id_office_id_fk" FOREIGN KEY ("released_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_invoice" ADD CONSTRAINT "submission_invoice_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_invoice" ADD CONSTRAINT "submission_invoice_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "closing_check_property" ON "closing_check" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "closing_check_payer" ON "closing_check" USING btree ("payer_id");--> statement-breakpoint
CREATE INDEX "closing_statement_history" ON "closing_statement" USING btree ("submission_id","created_at");