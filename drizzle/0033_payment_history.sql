CREATE TABLE "payment_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"payer_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"relationship_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"merchant" text NOT NULL,
	"revision" integer NOT NULL,
	"method" text NOT NULL,
	"amount" bigint NOT NULL,
	"recovery" bigint NOT NULL,
	"mandate_id" uuid,
	"due_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"return_url" text NOT NULL,
	"session" text,
	"intent" text,
	"charge" text,
	"state" text NOT NULL,
	"receipt_id" uuid,
	"disputed" boolean DEFAULT false NOT NULL,
	"revision_token" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "payment_attempt_session_unique" UNIQUE("session"),
	CONSTRAINT "payment_attempt_intent_unique" UNIQUE("intent"),
	CONSTRAINT "payment_attempt_charge_unique" UNIQUE("charge"),
	CONSTRAINT "attempt_money" CHECK ("payment_attempt"."amount">0 and "payment_attempt"."recovery">=0 and "payment_attempt"."recovery"+"payment_attempt"."amount"<=99999999)
);
--> statement-breakpoint
CREATE TABLE "collection_event" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"day" date NOT NULL,
	"charge_id" uuid,
	"revision" integer,
	CONSTRAINT "collection_event_charge_id_unique" UNIQUE("charge_id")
);
--> statement-breakpoint
CREATE TABLE "collection_rule" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" serial PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"rule" jsonb,
	"reason" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoice_recurrence" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"frequency" text NOT NULL,
	"first" date NOT NULL,
	"next" date NOT NULL,
	"through" date NOT NULL,
	"due_days" integer NOT NULL,
	"stopped_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "mandate_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mandate_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"amount" bigint NOT NULL,
	"state" text NOT NULL,
	"sent_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_mandate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"payer_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"relationship_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"merchant" text NOT NULL,
	"revision" integer NOT NULL,
	"method" text NOT NULL,
	"terms" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"customer" text,
	"payment_method" text,
	"provider_mandate" text
);
--> statement-breakpoint
CREATE TABLE "merchant_settings" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer PRIMARY KEY NOT NULL,
	"merchant" text NOT NULL,
	"settings" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "processor_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant" text NOT NULL,
	"native_id" text NOT NULL,
	"digest" text NOT NULL,
	"kind" text NOT NULL,
	"resource" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempt_id" uuid,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "processor_movement" (
	"id" text PRIMARY KEY NOT NULL,
	"attempt_id" uuid NOT NULL,
	"movement" jsonb NOT NULL,
	"payout_id" uuid,
	"receipt_id" uuid,
	"entry_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stripe_payout" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant" text NOT NULL,
	"remote_id" text NOT NULL,
	"amount" bigint NOT NULL,
	"arrival" date NOT NULL,
	"state" text NOT NULL,
	"parts" jsonb NOT NULL,
	"entry_id" uuid,
	"bank_line_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stripe_payout_remote_id_unique" UNIQUE("remote_id"),
	CONSTRAINT "stripe_payout_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "stripe_payout_bank_line_id_unique" UNIQUE("bank_line_id")
);
--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_revision_merchant_settings_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."merchant_settings"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_mandate_id_payment_mandate_id_fk" FOREIGN KEY ("mandate_id") REFERENCES "public"."payment_mandate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_receipt_id_billing_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_charge_id_invoice_id_fk" FOREIGN KEY ("charge_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_revision_collection_rule_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."collection_rule"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_rule" ADD CONSTRAINT "collection_rule_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_rule" ADD CONSTRAINT "collection_rule_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_recurrence" ADD CONSTRAINT "invoice_recurrence_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_recurrence" ADD CONSTRAINT "invoice_recurrence_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_recurrence" ADD CONSTRAINT "invoice_recurrence_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mandate_notice" ADD CONSTRAINT "mandate_notice_mandate_id_payment_mandate_id_fk" FOREIGN KEY ("mandate_id") REFERENCES "public"."payment_mandate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_revision_merchant_settings_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."merchant_settings"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_settings" ADD CONSTRAINT "merchant_settings_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_settings" ADD CONSTRAINT "merchant_settings_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_event" ADD CONSTRAINT "processor_event_attempt_id_payment_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD CONSTRAINT "processor_movement_attempt_id_payment_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD CONSTRAINT "processor_movement_payout_id_stripe_payout_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."stripe_payout"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD CONSTRAINT "processor_movement_receipt_id_billing_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD CONSTRAINT "processor_movement_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stripe_payout" ADD CONSTRAINT "stripe_payout_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stripe_payout" ADD CONSTRAINT "stripe_payout_bank_line_id_bank_transaction_id_fk" FOREIGN KEY ("bank_line_id") REFERENCES "public"."bank_transaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempt_invoice" ON "payment_attempt" USING btree ("invoice_id","state");--> statement-breakpoint
CREATE INDEX "attempt_user" ON "payment_attempt" USING btree ("user_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "automatic_installment" ON "payment_attempt" USING btree ("invoice_id","due_on");--> statement-breakpoint
CREATE INDEX "collection_invoice" ON "collection_event" USING btree ("invoice_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "collection_once" ON "collection_event" USING btree ("invoice_id","day","kind") WHERE "collection_event"."charge_id" is not null;--> statement-breakpoint
CREATE INDEX "rule_scope" ON "collection_rule" USING btree ("scope");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_recurrence_once" ON "invoice_recurrence" USING btree ("invoice_id") WHERE "invoice_recurrence"."stopped_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "mandate_notice_once" ON "mandate_notice" USING btree ("mandate_id","due_on");--> statement-breakpoint
CREATE INDEX "mandate_owner" ON "payment_mandate" USING btree ("user_id","property_id");--> statement-breakpoint
CREATE INDEX "mandate_link" ON "payment_mandate" USING btree ("relationship_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mandate_active" ON "payment_mandate" USING btree ("invoice_id","user_id") WHERE "payment_mandate"."cancelled_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "processor_identity" ON "processor_event" USING btree ("merchant","native_id");--> statement-breakpoint
CREATE INDEX "processor_attempt" ON "processor_event" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "movement_attempt" ON "processor_movement" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "movement_payout" ON "processor_movement" USING btree ("payout_id");