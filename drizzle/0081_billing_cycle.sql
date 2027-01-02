CREATE TABLE "billing_cycle_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cycle_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"person_id" uuid,
	"position" integer NOT NULL,
	"email" text,
	"state" text NOT NULL,
	"data" jsonb NOT NULL,
	"sent_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_cycle_policy" (
	"revision" serial PRIMARY KEY NOT NULL,
	"settings" jsonb NOT NULL,
	"since" date NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_cycle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"made_on" date,
	"revision" integer NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"reason" text,
	"late_count" integer DEFAULT 0 NOT NULL,
	"late_cents" bigint DEFAULT 0 NOT NULL,
	"pack_key" text,
	"pack_hash" text,
	"asked_on" date,
	"mailed_on" date,
	"mailed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_cycle_pack_key_unique" UNIQUE("pack_key"),
	CONSTRAINT "billing_cycle_skipped" CHECK ("billing_cycle"."made_on" is not null or ("billing_cycle"."actor_id" is not null and "billing_cycle"."reason" is not null)),
	CONSTRAINT "billing_cycle_pack" CHECK (num_nonnulls("billing_cycle"."pack_key","billing_cycle"."pack_hash") in (0,2)),
	CONSTRAINT "billing_cycle_mailed" CHECK (num_nonnulls("billing_cycle"."mailed_on","billing_cycle"."mailed_by") in (0,2) and ("billing_cycle"."mailed_on" is null or "billing_cycle"."pack_key" is not null))
);
--> statement-breakpoint
CREATE TABLE "payment_attempt_part" (
	"attempt_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"cents" bigint NOT NULL,
	CONSTRAINT "payment_attempt_part_attempt_id_invoice_id_pk" PRIMARY KEY("attempt_id","invoice_id"),
	CONSTRAINT "attempt_part_amount" CHECK ("payment_attempt_part"."cents">0)
);
--> statement-breakpoint
ALTER TABLE "billing_cycle_item" ADD CONSTRAINT "billing_cycle_item_cycle_id_billing_cycle_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."billing_cycle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle_item" ADD CONSTRAINT "billing_cycle_item_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle_item" ADD CONSTRAINT "billing_cycle_item_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle_policy" ADD CONSTRAINT "billing_cycle_policy_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle_policy" ADD CONSTRAINT "billing_cycle_policy_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle" ADD CONSTRAINT "billing_cycle_revision_billing_cycle_policy_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."billing_cycle_policy"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle" ADD CONSTRAINT "billing_cycle_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle" ADD CONSTRAINT "billing_cycle_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle" ADD CONSTRAINT "billing_cycle_mailed_by_user_id_fk" FOREIGN KEY ("mailed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt_part" ADD CONSTRAINT "payment_attempt_part_attempt_id_payment_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt_part" ADD CONSTRAINT "payment_attempt_part_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_cycle_home" ON "billing_cycle_item" USING btree ("cycle_id","property_id");--> statement-breakpoint
CREATE INDEX "cycle_item_property" ON "billing_cycle_item" USING btree ("property_id","created_at");--> statement-breakpoint
CREATE INDEX "cycle_item_person" ON "billing_cycle_item" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "cycle_item_queued" ON "billing_cycle_item" USING btree ("created_at") WHERE "billing_cycle_item"."state"='queued';--> statement-breakpoint
CREATE UNIQUE INDEX "billing_cycle_day" ON "billing_cycle" USING btree ("kind","day");--> statement-breakpoint
CREATE INDEX "attempt_part_invoice" ON "payment_attempt_part" USING btree ("invoice_id");--> statement-breakpoint
-- Hand-written from here on. What each online payment so far pays is on its one
-- invoice. Nothing else is filled in: without settings no cycle runs.
INSERT INTO "payment_attempt_part" ("attempt_id","invoice_id","cents")
	SELECT "id","invoice_id","amount" FROM "payment_attempt";--> statement-breakpoint
CREATE TRIGGER "billing_cycle_reference" AFTER INSERT ON "billing_cycle" FOR EACH ROW EXECUTE FUNCTION give_record_reference('CYC');
