CREATE TABLE "invoice_charge" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"installment" integer NOT NULL,
	"cycle" integer NOT NULL,
	"revision" integer NOT NULL,
	"day" date NOT NULL,
	"cents" bigint NOT NULL,
	"note" text,
	"entry_id" uuid NOT NULL,
	"removed_on" date,
	"removed_at" timestamp with time zone,
	"removed_by" text,
	"reason" text,
	"removal_id" uuid,
	CONSTRAINT "invoice_charge_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "invoice_charge_removal_id_unique" UNIQUE("removal_id"),
	CONSTRAINT "invoice_charge_cents" CHECK ("invoice_charge"."cents">0),
	CONSTRAINT "invoice_charge_removal" CHECK (num_nonnulls("invoice_charge"."removal_id","invoice_charge"."removed_on","invoice_charge"."removed_at","invoice_charge"."reason") in (0,4))
);
--> statement-breakpoint
DROP INDEX "collection_cycle";--> statement-breakpoint
DROP INDEX "collection_removal";--> statement-breakpoint
DROP INDEX "collection_once";--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_revision_collection_rule_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."collection_rule"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_removed_by_user_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_removal_id_journal_entry_id_fk" FOREIGN KEY ("removal_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_charge_position" ON "invoice_charge" USING btree ("invoice_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_charge_cycle" ON "invoice_charge" USING btree ("invoice_id","installment","cycle") WHERE "invoice_charge"."removal_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "collection_once" ON "collection_event" USING btree ("invoice_id","day","kind") WHERE "collection_event"."charge_id" is not null;--> statement-breakpoint
ALTER TABLE "collection_event" DROP COLUMN "installment";--> statement-breakpoint
ALTER TABLE "collection_event" DROP COLUMN "cycle";--> statement-breakpoint
ALTER TABLE "collection_event" DROP COLUMN "automatic";--> statement-breakpoint
ALTER TABLE "collection_event" DROP COLUMN "removed_at";