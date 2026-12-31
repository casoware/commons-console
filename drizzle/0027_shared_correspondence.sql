CREATE TABLE "mail_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"changed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"outcome" text NOT NULL,
	"accepted" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_cursor" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"folder" text NOT NULL,
	"validity" text NOT NULL,
	"last_uid" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_attachment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"bytes" integer NOT NULL,
	"digest" text NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	CONSTRAINT "mail_attachment_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "mail_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"status" text NOT NULL,
	"header_id" text NOT NULL,
	"header_references" text[] DEFAULT '{}' NOT NULL,
	"sender" text NOT NULL,
	"reply_to" text[] DEFAULT '{}' NOT NULL,
	"recipients" text[] DEFAULT '{}' NOT NULL,
	"cc" text[] DEFAULT '{}' NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"received_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"reply_to_id" uuid,
	"bounce" boolean DEFAULT false NOT NULL,
	"source" text,
	"draft_version" integer DEFAULT 1 NOT NULL,
	"thread_version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_read" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"version" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_thread" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"assigned_to" text,
	"priority" boolean DEFAULT false NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"follow_up" timestamp (3) with time zone,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "mail_thread_state" CHECK ("mail_thread"."state" in ('open','waiting','resolved'))
);
--> statement-breakpoint
CREATE TABLE "mail_transport" (
	"mailbox_id" uuid PRIMARY KEY NOT NULL,
	"encrypted" text NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mailbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"address" text NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"signature" text DEFAULT '' NOT NULL,
	"templates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_sync" timestamp (3) with time zone,
	"sync_state" text DEFAULT 'unconfigured' NOT NULL,
	"sync_started" timestamp (3) with time zone,
	"auto_sync" boolean DEFAULT false NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	CONSTRAINT "mailbox_address_unique" UNIQUE("address")
);
--> statement-breakpoint
ALTER TABLE "mail_attempt" ADD CONSTRAINT "mail_attempt_message_id_mail_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_message"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_attempt" ADD CONSTRAINT "mail_attempt_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_attempt" ADD CONSTRAINT "mail_attempt_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_cursor" ADD CONSTRAINT "mail_cursor_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_attachment" ADD CONSTRAINT "mail_attachment_message_id_mail_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_message"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message" ADD CONSTRAINT "mail_message_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message" ADD CONSTRAINT "mail_message_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message" ADD CONSTRAINT "mail_message_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message" ADD CONSTRAINT "mail_message_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_note" ADD CONSTRAINT "mail_note_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_note" ADD CONSTRAINT "mail_note_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_note" ADD CONSTRAINT "mail_note_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_read" ADD CONSTRAINT "mail_read_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_read" ADD CONSTRAINT "mail_read_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_thread" ADD CONSTRAINT "mail_thread_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_thread" ADD CONSTRAINT "mail_thread_assigned_to_user_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_transport" ADD CONSTRAINT "mail_transport_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailbox" ADD CONSTRAINT "mailbox_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailbox" ADD CONSTRAINT "mailbox_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_attempt_message_idx" ON "mail_attempt" USING btree ("message_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_attempt_actor_idx" ON "mail_attempt" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mail_attempt_office_idx" ON "mail_attempt" USING btree ("office_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_cursor_box_folder_idx" ON "mail_cursor" USING btree ("mailbox_id","folder");--> statement-breakpoint
CREATE INDEX "mail_attachment_message_idx" ON "mail_attachment" USING btree ("message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_source_idx" ON "mail_message" USING btree ("mailbox_id","source");--> statement-breakpoint
CREATE INDEX "mail_message_header_idx" ON "mail_message" USING btree ("mailbox_id","header_id");--> statement-breakpoint
CREATE INDEX "mail_message_thread_idx" ON "mail_message" USING btree ("thread_id","received_at");--> statement-breakpoint
CREATE INDEX "mail_message_actor_idx" ON "mail_message" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mail_message_office_idx" ON "mail_message" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "mail_notes_thread_idx" ON "mail_note" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_notes_actor_idx" ON "mail_note" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mail_notes_office_idx" ON "mail_note" USING btree ("office_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_read_user_idx" ON "mail_read" USING btree ("user_id","thread_id");--> statement-breakpoint
CREATE INDEX "mail_queue_idx" ON "mail_thread" USING btree ("mailbox_id","state","updated_at");--> statement-breakpoint
CREATE INDEX "mail_assignment_idx" ON "mail_thread" USING btree ("assigned_to","follow_up");--> statement-breakpoint
CREATE INDEX "mailbox_actor_idx" ON "mailbox" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mailbox_office_idx" ON "mailbox" USING btree ("office_id");