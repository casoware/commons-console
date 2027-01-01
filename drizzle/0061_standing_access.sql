ALTER TABLE "office_term" DROP CONSTRAINT "office_term_interval";--> statement-breakpoint
ALTER TABLE "access_grant" ADD COLUMN "expected_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "access_grant" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "office_term" ADD COLUMN "expected_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "office_term" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "office_term" ADD COLUMN "replaces_id" uuid;--> statement-breakpoint
ALTER TABLE "property_relationship" ADD COLUMN "expected_end" date;--> statement-breakpoint
ALTER TABLE "property_relationship" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "office_term" ADD CONSTRAINT "office_term_replaces_id_office_term_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."office_term"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_expected" CHECK ("access_grant"."expected_end">"access_grant"."starts_at");--> statement-breakpoint
ALTER TABLE "office_term" ADD CONSTRAINT "office_term_expected" CHECK ("office_term"."expected_end">"office_term"."starts_at");--> statement-breakpoint
ALTER TABLE "office_term" ADD CONSTRAINT "office_term_interval" CHECK ("office_term"."ends_at" is null or "office_term"."ends_at">"office_term"."starts_at");--> statement-breakpoint
ALTER TABLE "property_relationship" ADD CONSTRAINT "relationship_expected" CHECK ("property_relationship"."expected_end" > "property_relationship"."starts_on");--> statement-breakpoint
-- Hand-written from here. Add it again after generating this file anew.
-- Ends that are still to come become expected ends, so nobody in place loses
-- access at the old date. What has ended or was revoked stays as it is, and a
-- delegation keeps its end, which was always chosen for that one absence.
DO $$
DECLARE
 zone text := coalesce((SELECT timezone FROM association WHERE singleton), 'America/New_York');
 seats integer;
 homes integer;
 rights integer;
 links integer;
BEGIN
 UPDATE office_term SET expected_end = ends_at;
 UPDATE office_term SET ends_at = NULL WHERE revoked_at IS NULL AND ends_at > now();
 GET DIAGNOSTICS seats = ROW_COUNT;
 -- A resident's rights follow the relationship they came with. Its planned end
 -- moves below, and nobody has to look at the rights themselves.
 UPDATE access_grant g SET ends_at = NULL
 WHERE g.revoked_at IS NULL AND g.ends_at > now() AND g.role IN ('owner', 'resident') AND EXISTS (
  SELECT 1 FROM home_invitation i JOIN property_relationship r ON r.id = i.relationship_id
  WHERE i.user_id = g.user_id AND i.approved_at IS NOT NULL AND i.revoked_at IS NULL
  AND r.property_id::text = g.property_id AND r.starts_on IS NOT NULL
  AND r.ends_on::timestamp AT TIME ZONE zone = g.ends_at
 );
 GET DIAGNOSTICS homes = ROW_COUNT;
 -- Nothing says whether any other end was a term's or meant as temporary. The
 -- right stays, and the register lists it for a person to keep or to end.
 UPDATE access_grant SET expected_end = ends_at, ends_at = NULL
 WHERE revoked_at IS NULL AND ends_at > now();
 GET DIAGNOSTICS rights = ROW_COUNT;
 UPDATE property_relationship SET expected_end = ends_on, ends_on = NULL
 WHERE role <> 'vacancy' AND starts_on IS NOT NULL AND ends_on > (now() AT TIME ZONE zone)::date;
 GET DIAGNOSTICS links = ROW_COUNT;
 IF seats + homes + rights + links > 0 THEN
  INSERT INTO audit_event (id, actor_type, action, subject_type, metadata)
  VALUES (gen_random_uuid(), 'system', 'access.standing', 'installation', jsonb_build_object(
   'terms', seats, 'residentRights', homes, 'rightsToReview', rights, 'relationships', links));
 END IF;
END;
$$;
