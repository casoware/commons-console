CREATE TABLE "account_recovery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_id" text NOT NULL,
	"custodian_id" text NOT NULL,
	"grant_id" uuid NOT NULL,
	"evidence_id" uuid NOT NULL,
	"factor_id" text NOT NULL,
	"address_digest" text NOT NULL,
	"token_digest" text NOT NULL,
	"approved_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"cancelled_at" timestamp (3) with time zone,
	"completed_at" timestamp (3) with time zone,
	CONSTRAINT "account_recovery_token_digest_unique" UNIQUE("token_digest"),
	CONSTRAINT "recovery_separation" CHECK ("account_recovery"."target_id"<>"account_recovery"."custodian_id" and "account_recovery"."expires_at">"account_recovery"."approved_at" and ("account_recovery"."completed_at" is null or "account_recovery"."cancelled_at" is null))
);
--> statement-breakpoint
ALTER TABLE "account_recovery" ADD CONSTRAINT "account_recovery_target_id_user_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_recovery" ADD CONSTRAINT "account_recovery_custodian_id_user_id_fk" FOREIGN KEY ("custodian_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_recovery" ADD CONSTRAINT "account_recovery_grant_id_access_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."access_grant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_recovery" ADD CONSTRAINT "account_recovery_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recovery_grant" ON "account_recovery" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "recovery_target" ON "account_recovery" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "recovery_custodian" ON "account_recovery" USING btree ("custodian_id");--> statement-breakpoint
CREATE INDEX "recovery_evidence" ON "account_recovery" USING btree ("evidence_id");