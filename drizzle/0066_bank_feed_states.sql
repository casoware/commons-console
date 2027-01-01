CREATE TABLE "bank_balance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bank_id" uuid NOT NULL,
	"cents" bigint NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_feed_exception" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bank_id" uuid NOT NULL,
	"line_key" text NOT NULL,
	"reason" text NOT NULL,
	"occurred_on" date,
	"amount" text NOT NULL,
	"description" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "institution" text;--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "last_digits" text;--> statement-breakpoint
ALTER TABLE "bank_feed" ADD COLUMN "progress" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_feed" ADD COLUMN "notices" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_balance" ADD CONSTRAINT "bank_balance_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_feed_exception" ADD CONSTRAINT "bank_feed_exception_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_feed_exception" ADD CONSTRAINT "bank_feed_exception_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_balance_reported" ON "bank_balance" USING btree ("bank_id","reported_at");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_feed_exception_line" ON "bank_feed_exception" USING btree ("bank_id","line_key");--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_last_digits" CHECK ("bank_account"."last_digits" ~ '^[0-9]{3,4}$');