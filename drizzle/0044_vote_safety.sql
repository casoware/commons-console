ALTER TABLE "vote_participation" DROP CONSTRAINT "vote_participation_seat_id_unique";--> statement-breakpoint
ALTER TABLE "vote_proxy" ALTER COLUMN "delegate_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "property_id" uuid;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "board_user" text;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "relationship_id" uuid;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "holder_id" text;--> statement-breakpoint
ALTER TABLE "meeting" ADD COLUMN "terms_revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
UPDATE "meeting" SET "terms_revision"="revision";--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD COLUMN "grantor_id" uuid;--> statement-breakpoint
-- Every earlier proxy was granted online by an account frozen on that entitlement.
UPDATE "vote_proxy" p SET "grantor_id"=(
	SELECT a."id" FROM "voting_authority" a JOIN "voting_seat" s ON s."id"=a."seat_id"
	WHERE a."seat_id"=p."seat_id" AND a."user_id"=p."created_by"
	ORDER BY (a."id"=s."designated") DESC NULLS LAST, a."role"='owner' DESC, a."id" LIMIT 1
);--> statement-breakpoint
ALTER TABLE "vote_proxy" ALTER COLUMN "grantor_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD COLUMN "holder_name" text;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD COLUMN "received_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD COLUMN "evidence_id" uuid;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD COLUMN "received_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD COLUMN "voided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD COLUMN "voided_by" text;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD COLUMN "void_reason" text;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_board_user_user_id_fk" FOREIGN KEY ("board_user") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_holder_id_user_id_fk" FOREIGN KEY ("holder_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_grantor_id_voting_authority_id_fk" FOREIGN KEY ("grantor_id") REFERENCES "public"."voting_authority"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD CONSTRAINT "vote_participation_voided_by_user_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "property_attendance_once" ON "meeting_attendance" USING btree ("meeting_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_attendance_once" ON "meeting_attendance" USING btree ("meeting_id","board_user");--> statement-breakpoint
CREATE UNIQUE INDEX "vote_exercise_once" ON "vote_participation" USING btree ("seat_id") WHERE "vote_participation"."voided_at" is null;--> statement-breakpoint
CREATE INDEX "vote_participation_seat" ON "vote_participation" USING btree ("seat_id");--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "proxy_holder" CHECK (num_nonnulls("vote_proxy"."delegate_id","vote_proxy"."holder_name")>0 and ("vote_proxy"."holder_name" is null)=("vote_proxy"."received_at" is null));--> statement-breakpoint
ALTER TABLE "vote_participation" ADD CONSTRAINT "vote_entry_void" CHECK (num_nonnulls("vote_participation"."voided_at","vote_participation"."voided_by","vote_participation"."void_reason") in (0,3) and ("vote_participation"."voided_at" is null or "vote_participation"."channel"<>'online'));--> statement-breakpoint
-- A stored whole percent p keeps its meaning as "at least p/100".
UPDATE "vote_contest" SET "rules"=jsonb_set("rules",'{threshold}',jsonb_build_object('numerator',("rules"->>'threshold')::int,'denominator',100,'comparison','at least'))
WHERE jsonb_typeof("rules"->'threshold')='number';
