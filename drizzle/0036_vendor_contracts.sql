CREATE TABLE "vendor_bid" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"project" text NOT NULL,
	"scope" text NOT NULL,
	"basis" text NOT NULL,
	"cents" bigint NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"received" date NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bid_amount" CHECK ("vendor_bid"."currency"='USD' and "vendor_bid"."cents" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "vendor_contract" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bid_id" uuid NOT NULL,
	"project" text NOT NULL,
	"resolution_id" uuid NOT NULL,
	"rationale" text NOT NULL,
	"starts" date NOT NULL,
	"ends" date,
	"expires_reminder" date,
	"renew_opens" date,
	"renew_by" date,
	"renew_reminder" date,
	"cancel_opens" date,
	"cancel_by" date,
	"cancel_reminder" date,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_contract_bid_id_unique" UNIQUE("bid_id"),
	CONSTRAINT "vendor_contract_project_unique" UNIQUE("project"),
	CONSTRAINT "contract_dates" CHECK (
 ("vendor_contract"."ends" is null or "vendor_contract"."ends">="vendor_contract"."starts") and ("vendor_contract"."expires_reminder" is null or ("vendor_contract"."ends" is not null and "vendor_contract"."expires_reminder"<"vendor_contract"."ends"))
 and ("vendor_contract"."renew_opens" is null or ("vendor_contract"."renew_by" is not null and "vendor_contract"."renew_opens"<="vendor_contract"."renew_by")) and ("vendor_contract"."renew_reminder" is null or ("vendor_contract"."renew_by" is not null and "vendor_contract"."renew_reminder"<"vendor_contract"."renew_by"))
 and ("vendor_contract"."cancel_opens" is null or ("vendor_contract"."cancel_by" is not null and "vendor_contract"."cancel_opens"<="vendor_contract"."cancel_by")) and ("vendor_contract"."cancel_reminder" is null or ("vendor_contract"."cancel_by" is not null and "vendor_contract"."cancel_reminder"<"vendor_contract"."cancel_by")))
);
--> statement-breakpoint
CREATE TABLE "vendor_record_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"record_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"digest" text NOT NULL,
	"bytes" integer NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "vendor_record_file_record_id_unique" UNIQUE("record_id"),
	CONSTRAINT "vendor_record_file_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "vendor_record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"bid_id" uuid,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"details" text NOT NULL,
	"effective" date NOT NULL,
	"expires" date,
	"remind" date,
	"replaces" uuid,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_record_replaces_unique" UNIQUE("replaces"),
	CONSTRAINT "vendor_record_dates" CHECK (
 ("vendor_record"."expires" is null or "vendor_record"."expires">="vendor_record"."effective") and ("vendor_record"."remind" is null or ("vendor_record"."expires" is not null and "vendor_record"."remind"<"vendor_record"."expires")) and ("vendor_record"."kind"<>'service' or "vendor_record"."expires" is null))
);
--> statement-breakpoint
CREATE TABLE "vendor_reminder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_id" uuid,
	"record_id" uuid,
	"kind" text NOT NULL,
	"recipient_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_due_item" CHECK (num_nonnulls("vendor_reminder"."contract_id","vendor_reminder"."record_id")=1)
);
--> statement-breakpoint
ALTER TABLE "vendor_bid" ADD CONSTRAINT "vendor_bid_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bid" ADD CONSTRAINT "vendor_bid_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bid" ADD CONSTRAINT "vendor_bid_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_contract" ADD CONSTRAINT "vendor_contract_bid_id_vendor_bid_id_fk" FOREIGN KEY ("bid_id") REFERENCES "public"."vendor_bid"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_contract" ADD CONSTRAINT "vendor_contract_resolution_id_meeting_resolution_id_fk" FOREIGN KEY ("resolution_id") REFERENCES "public"."meeting_resolution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_contract" ADD CONSTRAINT "vendor_contract_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_contract" ADD CONSTRAINT "vendor_contract_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record_file" ADD CONSTRAINT "vendor_record_file_record_id_vendor_record_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."vendor_record"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_bid_id_vendor_bid_id_fk" FOREIGN KEY ("bid_id") REFERENCES "public"."vendor_bid"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_replaces_vendor_record_id_fk" FOREIGN KEY ("replaces") REFERENCES "public"."vendor_record"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_reminder" ADD CONSTRAINT "vendor_reminder_contract_id_vendor_contract_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."vendor_contract"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_reminder" ADD CONSTRAINT "vendor_reminder_record_id_vendor_record_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."vendor_record"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_reminder" ADD CONSTRAINT "vendor_reminder_recipient_id_user_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bid_project" ON "vendor_bid" USING btree ("project");--> statement-breakpoint
CREATE INDEX "bid_vendor" ON "vendor_bid" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "contract_resolution" ON "vendor_contract" USING btree ("resolution_id");--> statement-breakpoint
CREATE INDEX "vendor_record_vendor" ON "vendor_record" USING btree ("vendor_id","effective");--> statement-breakpoint
CREATE INDEX "vendor_record_bid" ON "vendor_record" USING btree ("bid_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_contract_reminder" ON "vendor_reminder" USING btree ("contract_id","kind","recipient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_record_reminder" ON "vendor_reminder" USING btree ("record_id","kind","recipient_id");