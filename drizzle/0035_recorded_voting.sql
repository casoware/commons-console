CREATE TABLE "vote_proxy" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seat_id" uuid NOT NULL,
	"delegate_id" uuid NOT NULL,
	"accepted_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"verified_by" text,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recorded_vote" (
	"participation_id" uuid PRIMARY KEY NOT NULL,
	"choices" integer[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"seat_id" uuid,
	"action" text NOT NULL,
	"note" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_tally" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"result" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_contest" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"meeting_revision" integer NOT NULL,
	"family_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"binding" boolean NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"rules" jsonb NOT NULL,
	"question" jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"locked_at" timestamp with time zone,
	"certified_at" timestamp with time zone,
	"certified_by" text,
	"certification" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voting_authority" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seat_id" uuid NOT NULL,
	"name" text NOT NULL,
	"relationship_id" uuid,
	"person_id" uuid,
	"user_id" text,
	"role" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_checkin" (
	"seat_id" uuid PRIMARY KEY NOT NULL,
	"authority_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voting_delegate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_participation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seat_id" uuid NOT NULL,
	"authority_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vote_participation_seat_id_unique" UNIQUE("seat_id")
);
--> statement-breakpoint
CREATE TABLE "voting_seat" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"property_id" uuid,
	"board_user" text,
	"label" text NOT NULL,
	"state" text NOT NULL,
	"designated" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seat_subject" CHECK (num_nonnulls("voting_seat"."property_id","voting_seat"."board_user")=1)
);
--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_delegate_id_voting_delegate_id_fk" FOREIGN KEY ("delegate_id") REFERENCES "public"."voting_delegate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_verified_by_user_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_revoked_by_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_vote" ADD CONSTRAINT "recorded_vote_participation_id_vote_participation_id_fk" FOREIGN KEY ("participation_id") REFERENCES "public"."vote_participation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_history" ADD CONSTRAINT "vote_history_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_history" ADD CONSTRAINT "vote_history_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_history" ADD CONSTRAINT "vote_history_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_tally" ADD CONSTRAINT "vote_tally_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_tally" ADD CONSTRAINT "vote_tally_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_contest" ADD CONSTRAINT "vote_contest_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_contest" ADD CONSTRAINT "vote_contest_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_contest" ADD CONSTRAINT "vote_contest_certified_by_user_id_fk" FOREIGN KEY ("certified_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_contest" ADD CONSTRAINT "vote_contest_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_authority" ADD CONSTRAINT "voting_authority_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_authority" ADD CONSTRAINT "voting_authority_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_authority" ADD CONSTRAINT "voting_authority_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_authority" ADD CONSTRAINT "voting_authority_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_checkin" ADD CONSTRAINT "vote_checkin_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_checkin" ADD CONSTRAINT "vote_checkin_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_delegate" ADD CONSTRAINT "voting_delegate_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_delegate" ADD CONSTRAINT "voting_delegate_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD CONSTRAINT "vote_participation_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD CONSTRAINT "vote_participation_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD CONSTRAINT "voting_seat_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD CONSTRAINT "voting_seat_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD CONSTRAINT "voting_seat_board_user_user_id_fk" FOREIGN KEY ("board_user") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD CONSTRAINT "voting_seat_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "current_proxy" ON "vote_proxy" USING btree ("seat_id") WHERE "vote_proxy"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "vote_history_idx" ON "vote_history" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE INDEX "vote_tally_idx" ON "vote_tally" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vote_version" ON "vote_contest" USING btree ("family_id","revision");--> statement-breakpoint
CREATE INDEX "vote_meeting" ON "vote_contest" USING btree ("meeting_id","status");--> statement-breakpoint
CREATE INDEX "authority_seat" ON "voting_authority" USING btree ("seat_id");--> statement-breakpoint
CREATE INDEX "authority_user" ON "voting_authority" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vote_delegate" ON "voting_delegate" USING btree ("contest_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "property_vote" ON "voting_seat" USING btree ("contest_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_vote" ON "voting_seat" USING btree ("contest_id","board_user");