CREATE TABLE "vote_ballot_issue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seat_id" uuid NOT NULL,
	"method" text DEFAULT 'outside' NOT NULL,
	"channel" text NOT NULL,
	"proxy_id" uuid,
	"replaces_id" uuid,
	"returned_on" date,
	"returned_by" text,
	"voided_at" timestamp with time zone,
	"voided_by" text,
	"void_reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vote_issue_outside" CHECK ("vote_ballot_issue"."method"='outside'),
	CONSTRAINT "vote_issue_channel" CHECK ("vote_ballot_issue"."channel" in ('online','paper','in person')),
	CONSTRAINT "vote_issue_returned" CHECK (num_nonnulls("vote_ballot_issue"."returned_on","vote_ballot_issue"."returned_by") in (0,2)),
	CONSTRAINT "vote_issue_void" CHECK (num_nonnulls("vote_ballot_issue"."voided_at","vote_ballot_issue"."voided_by","vote_ballot_issue"."void_reason") in (0,3) and ("vote_ballot_issue"."void_reason" is null or "vote_ballot_issue"."void_reason" in ('identity checked','ownership record checked','authority confirmed','authority disputed','not entitled under the adopted rule','standing confirmed','signed paper on file','withdrawn in writing','lost or not delivered','spoiled and handed back unread','not used before online voting closed','authority changed','marked by mistake'))
 and ("vote_ballot_issue"."voided_at" is null or "vote_ballot_issue"."returned_on" is null or "vote_ballot_issue"."void_reason"='marked by mistake'))
);
--> statement-breakpoint
CREATE TABLE "vote_tie_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"tied" text[] NOT NULL,
	"chosen" text[] NOT NULL,
	"decided_by" text NOT NULL,
	"note" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_certificate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"method" text DEFAULT 'outside' NOT NULL,
	"corrects_id" uuid,
	"totals" integer[] NOT NULL,
	"issued" integer NOT NULL,
	"returned" integer NOT NULL,
	"spoiled" integer NOT NULL,
	"abstained" integer NOT NULL,
	"tellers" jsonb NOT NULL,
	"procedure" text NOT NULL,
	"counted_at" timestamp with time zone NOT NULL,
	"evidence_id" uuid NOT NULL,
	"note" text,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"rejected_at" timestamp with time zone,
	"rejected_by" text,
	"rejection" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vote_certificate_outside" CHECK ("vote_certificate"."method"='outside'),
	CONSTRAINT "vote_certificate_sums" CHECK (0<=all("vote_certificate"."totals") and least("vote_certificate"."spoiled","vote_certificate"."abstained")>=0 and "vote_certificate"."issued">="vote_certificate"."returned" and "vote_certificate"."returned">="vote_certificate"."spoiled"+"vote_certificate"."abstained"),
	CONSTRAINT "vote_certificate_two_people" CHECK (num_nonnulls("vote_certificate"."confirmed_at","vote_certificate"."confirmed_by") in (0,2) and "vote_certificate"."confirmed_by" is distinct from "vote_certificate"."created_by"),
	CONSTRAINT "vote_certificate_rejected" CHECK (num_nonnulls("vote_certificate"."rejected_at","vote_certificate"."rejected_by","vote_certificate"."rejection") in (0,3) and num_nonnulls("vote_certificate"."confirmed_at","vote_certificate"."rejected_at")<2)
);
--> statement-breakpoint
ALTER TABLE "document" DROP CONSTRAINT "document_evidence";--> statement-breakpoint
ALTER TABLE "vote_history" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "vote_tally" ADD COLUMN "certificate_id" uuid;--> statement-breakpoint
ALTER TABLE "vote_contest" ADD COLUMN "method" text DEFAULT 'recorded' NOT NULL;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD COLUMN "method" text DEFAULT 'recorded' NOT NULL;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD COLUMN "method" text DEFAULT 'recorded' NOT NULL;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD COLUMN "votes" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_proxy_id_vote_proxy_id_fk" FOREIGN KEY ("proxy_id") REFERENCES "public"."vote_proxy"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_replaces_id_vote_ballot_issue_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."vote_ballot_issue"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_returned_by_user_id_fk" FOREIGN KEY ("returned_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_voided_by_user_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_tie_decision" ADD CONSTRAINT "vote_tie_decision_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_tie_decision" ADD CONSTRAINT "vote_tie_decision_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_corrects_id_vote_certificate_id_fk" FOREIGN KEY ("corrects_id") REFERENCES "public"."vote_certificate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_rejected_by_user_id_fk" FOREIGN KEY ("rejected_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vote_issue_once" ON "vote_ballot_issue" USING btree ("seat_id") WHERE "vote_ballot_issue"."voided_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "vote_issue_replaces" ON "vote_ballot_issue" USING btree ("replaces_id");--> statement-breakpoint
CREATE INDEX "vote_issue_seat" ON "vote_ballot_issue" USING btree ("seat_id");--> statement-breakpoint
CREATE INDEX "vote_tie_contest" ON "vote_tie_decision" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vote_certificate_pending" ON "vote_certificate" USING btree ("contest_id") WHERE "vote_certificate"."confirmed_at" is null and "vote_certificate"."rejected_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "vote_certificate_first" ON "vote_certificate" USING btree ("contest_id") WHERE "vote_certificate"."corrects_id" is null and "vote_certificate"."rejected_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "vote_certificate_corrects" ON "vote_certificate" USING btree ("corrects_id") WHERE "vote_certificate"."rejected_at" is null;--> statement-breakpoint
CREATE INDEX "vote_certificate_contest" ON "vote_certificate" USING btree ("contest_id","created_at");--> statement-breakpoint
ALTER TABLE "vote_tally" ADD CONSTRAINT "vote_tally_certificate_id_vote_certificate_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."vote_certificate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_evidence" CHECK ("document"."evidence" is null or ("document"."evidence" in ('recovery','property','journal','statement','invoice','proxy','contact','task','matter','certificate') and "document"."office_id" is null));--> statement-breakpoint
ALTER TABLE "vote_history" ADD CONSTRAINT "vote_history_reason" CHECK ("vote_history"."reason" in ('identity checked','ownership record checked','authority confirmed','authority disputed','not entitled under the adopted rule','standing confirmed','signed paper on file','withdrawn in writing','lost or not delivered','spoiled and handed back unread','not used before online voting closed','authority changed','marked by mistake'));--> statement-breakpoint
ALTER TABLE "vote_contest" ADD CONSTRAINT "vote_method" CHECK ("vote_contest"."method" in ('recorded','outside'));--> statement-breakpoint
ALTER TABLE "vote_participation" ADD CONSTRAINT "vote_participation_recorded" CHECK ("vote_participation"."method"='recorded');--> statement-breakpoint
ALTER TABLE "voting_seat" ADD CONSTRAINT "seat_votes" CHECK ("voting_seat"."votes">0);--> statement-breakpoint
-- Hand-written block: everything from here to the end of the file.
-- The method of a contest travels down to its seats and to what a seat can
-- have. A participation, and with it a recorded ballot, exists only under a
-- recorded contest. A ballot issue and a certificate exist only under a contest
-- counted outside. Neither end can change while the other refers to it.
ALTER TABLE vote_contest ADD CONSTRAINT vote_contest_method_key UNIQUE (id, method);
--> statement-breakpoint
ALTER TABLE voting_seat ADD CONSTRAINT voting_seat_method_key UNIQUE (id, method);
--> statement-breakpoint
ALTER TABLE voting_seat ADD CONSTRAINT voting_seat_method_fk FOREIGN KEY (contest_id, method) REFERENCES vote_contest (id, method);
--> statement-breakpoint
ALTER TABLE vote_participation ADD CONSTRAINT vote_participation_method_fk FOREIGN KEY (seat_id, method) REFERENCES voting_seat (id, method);
--> statement-breakpoint
ALTER TABLE vote_ballot_issue ADD CONSTRAINT vote_ballot_issue_method_fk FOREIGN KEY (seat_id, method) REFERENCES voting_seat (id, method);
--> statement-breakpoint
ALTER TABLE vote_certificate ADD CONSTRAINT vote_certificate_method_fk FOREIGN KEY (contest_id, method) REFERENCES vote_contest (id, method);
--> statement-breakpoint
-- A note about one home could say how it voted. Such a contest takes a reason
-- from the fixed list instead.
CREATE FUNCTION vote_history_wordless() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.seat_id IS NOT NULL AND NEW.note<>'' AND EXISTS(SELECT 1 FROM voting_seat WHERE id=NEW.seat_id AND method='outside') THEN
  RAISE EXCEPTION 'A contest counted outside takes no note about one home' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vote_history_wordless BEFORE INSERT OR UPDATE ON vote_history
 FOR EACH ROW EXECUTE FUNCTION vote_history_wordless();
--> statement-breakpoint
-- A recorded ballot never holds more votes than its entitlement carries.
CREATE FUNCTION recorded_vote_allotment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 q jsonb;
 carried integer;
BEGIN
 SELECT c.question, s.votes INTO q, carried FROM vote_participation p
  JOIN voting_seat s ON s.id=p.seat_id JOIN vote_contest c ON c.id=s.contest_id WHERE p.id=NEW.participation_id;
 IF cardinality(NEW.choices)<1
  OR cardinality(NEW.choices)>(CASE WHEN (q->>'cumulative')::boolean THEN (q->>'seats')::integer*carried ELSE (q->>'limit')::integer END)
  OR EXISTS(SELECT 1 FROM unnest(NEW.choices) mark WHERE mark IS NULL OR mark<-1 OR mark>=jsonb_array_length(q->'options') OR (mark=-1 AND cardinality(NEW.choices)>1))
  OR (NOT coalesce((q->>'cumulative')::boolean,false) AND cardinality(NEW.choices)>(SELECT count(DISTINCT mark) FROM unnest(NEW.choices) mark)) THEN
  RAISE EXCEPTION 'The ballot holds more votes than the entitlement carries' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER recorded_vote_allotment BEFORE INSERT OR UPDATE ON recorded_vote
 FOR EACH ROW EXECUTE FUNCTION recorded_vote_allotment();
--> statement-breakpoint
-- What an entitlement carries is settled before the contest opens.
CREATE FUNCTION voting_seat_votes_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.votes<>OLD.votes AND NOT EXISTS(SELECT 1 FROM vote_contest WHERE id=NEW.contest_id AND status IN ('draft','review')) THEN
  RAISE EXCEPTION 'The votes of an entitlement are fixed once the contest opens' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER voting_seat_votes_fixed BEFORE UPDATE ON voting_seat
 FOR EACH ROW EXECUTE FUNCTION voting_seat_votes_fixed();
--> statement-breakpoint
-- A certificate takes one decision, confirmed or rejected, and nothing else.
CREATE FUNCTION vote_certificate_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 decision text[] := ARRAY['confirmed_at','confirmed_by','rejected_at','rejected_by','rejection'];
BEGIN
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION 'An election certificate cannot be deleted' USING ERRCODE='check_violation';
 END IF;
 IF OLD.confirmed_at IS NOT NULL OR OLD.rejected_at IS NOT NULL OR to_jsonb(NEW)-decision<>to_jsonb(OLD)-decision THEN
  RAISE EXCEPTION 'An election certificate cannot be changed. Enter a correction' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vote_certificate_fixed BEFORE UPDATE OR DELETE ON vote_certificate
 FOR EACH ROW EXECUTE FUNCTION vote_certificate_fixed();
--> statement-breakpoint
-- A ballot is returned once and voided once. A voided one stays as it was.
CREATE FUNCTION vote_ballot_issue_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 progress text[] := ARRAY['returned_on','returned_by','voided_at','voided_by','void_reason'];
BEGIN
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION 'A ballot issue cannot be deleted' USING ERRCODE='check_violation';
 END IF;
 IF OLD.voided_at IS NOT NULL OR (OLD.returned_on IS NOT NULL AND (NEW.returned_on,NEW.returned_by) IS DISTINCT FROM (OLD.returned_on,OLD.returned_by))
  OR to_jsonb(NEW)-progress<>to_jsonb(OLD)-progress THEN
  RAISE EXCEPTION 'A ballot issue cannot be changed. Void it and issue a new ballot' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vote_ballot_issue_fixed BEFORE UPDATE OR DELETE ON vote_ballot_issue
 FOR EACH ROW EXECUTE FUNCTION vote_ballot_issue_fixed();
--> statement-breakpoint
CREATE FUNCTION vote_result_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'A recorded result cannot be changed' USING ERRCODE='check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vote_tally_fixed BEFORE UPDATE OR DELETE ON vote_tally
 FOR EACH ROW EXECUTE FUNCTION vote_result_fixed();
--> statement-breakpoint
CREATE TRIGGER vote_tie_decision_fixed BEFORE UPDATE OR DELETE ON vote_tie_decision
 FOR EACH ROW EXECUTE FUNCTION vote_result_fixed();
