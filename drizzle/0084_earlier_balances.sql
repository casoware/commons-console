ALTER TABLE "invoice_charge" ALTER COLUMN "cycle" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_charge" ALTER COLUMN "revision" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "late_from" date;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD COLUMN "month" text;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD COLUMN "carried_from" uuid;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_carried_from_invoice_id_fk" FOREIGN KEY ("carried_from") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_charge_carried" ON "invoice_charge" USING btree ("carried_from");--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_carried" CHECK (num_nonnulls("invoice_charge"."cycle","invoice_charge"."revision")=(case when "invoice_charge"."carried_from" is null then 2 else 0 end) and ("invoice_charge"."carried_from" is null or "invoice_charge"."month" is not null));