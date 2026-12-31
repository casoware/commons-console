CREATE TABLE "title_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"effective" date NOT NULL,
	"reason" text NOT NULL,
	"followup" text NOT NULL,
	"balances" jsonb NOT NULL,
	"welcome" text NOT NULL,
	"documents" uuid[] NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "title_participant" (
	"transfer_id" uuid NOT NULL,
	"relationship_id" uuid NOT NULL,
	"role" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "title_change" ADD CONSTRAINT "title_change_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_change" ADD CONSTRAINT "title_change_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_change" ADD CONSTRAINT "title_change_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_participant" ADD CONSTRAINT "title_participant_transfer_id_title_change_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."title_change"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_participant" ADD CONSTRAINT "title_participant_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "title_property" ON "title_change" USING btree ("property_id","effective");--> statement-breakpoint
CREATE UNIQUE INDEX "title_participant_once" ON "title_participant" USING btree ("relationship_id","role");--> statement-breakpoint
CREATE INDEX "title_change_participants" ON "title_participant" USING btree ("transfer_id");