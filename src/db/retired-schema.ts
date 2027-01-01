// Tables from the template this application started from. No feature reads or
// writes them, but existing databases have them. Dropping one takes a
// migration of its own.
import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";

const time = (name: string) =>
	timestamp(name, { withTimezone: true, precision: 3, mode: "date" });

export const apikey = pgTable(
	"apikey",
	{
		id: text("id").primaryKey(),
		configId: text("config_id").default("default").notNull(),
		name: text("name"),
		start: text("start"),
		referenceId: text("reference_id").notNull(),
		prefix: text("prefix"),
		key: text("key").notNull(),
		refillInterval: integer("refill_interval"),
		refillAmount: integer("refill_amount"),
		lastRefillAt: timestamp("last_refill_at", {
			mode: "date",
			withTimezone: true,
		}),
		enabled: boolean("enabled").default(true),
		rateLimitEnabled: boolean("rate_limit_enabled").default(true),
		rateLimitTimeWindow: integer("rate_limit_time_window").default(60_000),
		rateLimitMax: integer("rate_limit_max").default(1_000),
		requestCount: integer("request_count").default(0),
		remaining: integer("remaining"),
		lastRequest: timestamp("last_request", {
			mode: "date",
			withTimezone: true,
		}),
		expiresAt: timestamp("expires_at", {
			mode: "date",
			withTimezone: true,
		}),
		createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		permissions: text("permissions"),
		metadata: text("metadata"),
	},
	(table) => [
		index("apikey_config_id_idx").on(table.configId),
		index("apikey_reference_id_idx").on(table.referenceId),
		index("apikey_key_idx").on(table.key),
	],
);

export const organization = pgTable("organization", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	slug: text("slug").notNull().unique(),
	logo: text("logo"),
	metadata: text("metadata"),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});
export const member = pgTable(
	"member",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		userId: text("user_id").notNull(),
		role: text("role").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	},
	(t) => [
		uniqueIndex("member_organization_user_idx").on(t.organizationId, t.userId),
		uniqueIndex("member_single_owner_idx")
			.on(t.organizationId)
			.where(sql`${t.role}='owner'`),
		check(
			"member_single_role_check",
			sql`${t.role} IN ('owner','admin','member')`,
		),
		index("member_user_created_idx").on(t.userId, t.createdAt, t.id),
		index("member_org_created_idx").on(t.organizationId, t.createdAt, t.id),
	],
);
export const invitation = pgTable(
	"invitation",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		email: text("email").notNull(),
		role: text("role").notNull(),
		status: text("status").notNull(),
		inviterId: text("inviter_id").notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	},
	(t) => [
		index("invitation_org_status_idx").on(
			t.organizationId,
			t.status,
			t.expiresAt,
		),
	],
);

export const organizationNotes = pgTable(
	"organization_note",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id),
		title: text("title").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		index("organization_note_scope_created_idx").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
	],
);

export const flagDefinitions = pgTable(
	"feature_flag",
	{
		key: text("key").primaryKey(),
		description: text("description").notNull(),
		enabled: boolean("enabled").notNull().default(false),
		defaultValue: boolean("default_value").notNull().default(false),
		rolloutBasisPoints: integer("rollout_basis_points"),
		revision: integer("revision").notNull().default(1),
		createdAt: timestamp("created_at", {
			withTimezone: true,
			precision: 3,
		}).notNull(),
		updatedAt: timestamp("updated_at", {
			withTimezone: true,
			precision: 3,
		}).notNull(),
	},
	(t) => [
		check("feature_flag_revision", sql`${t.revision}>0`),
		check(
			"feature_flag_rollout",
			sql`${t.rolloutBasisPoints} IS NULL OR ${t.rolloutBasisPoints} BETWEEN 0 AND 10000`,
		),
		index("feature_flag_created").on(t.createdAt, t.key),
	],
);
export const flagOverrides = pgTable(
	"feature_flag_override",
	{
		id: uuid("id").primaryKey(),
		flagKey: text("flag_key")
			.notNull()
			.references(() => flagDefinitions.key),
		targetKind: text("target_kind").notNull(),
		targetId: text("target_id").notNull(),
		value: boolean("value").notNull(),
		createdAt: timestamp("created_at", {
			withTimezone: true,
			precision: 3,
		}).notNull(),
	},
	(t) => [
		check(
			"feature_flag_override_kind",
			sql`${t.targetKind} IN ('user','tenant')`,
		),
		uniqueIndex("feature_flag_override_target").on(
			t.flagKey,
			t.targetKind,
			t.targetId,
		),
		index("feature_flag_override_created").on(t.flagKey, t.createdAt, t.id),
	],
);

export const invoiceNinjaBindings = pgTable(
	"invoice_ninja_binding",
	{
		id: uuid("id").primaryKey(),
		scopeKind: varchar("scope_kind", { length: 6 }).notNull(),
		scopeId: varchar("scope_id", { length: 128 }).notNull(),
		localResourceId: varchar("local_resource_id", { length: 128 }).notNull(),
		connectionId: varchar("connection_id", { length: 64 }).notNull(),
		resourceKind: varchar("resource_kind", { length: 7 }).notNull(),
		remoteId: varchar("remote_id", { length: 128 }).notNull(),
		createdAt: time("created_at").notNull(),
		retiredAt: time("retired_at"),
		revision: integer("revision").notNull().default(0),
		leaseToken: uuid("lease_token"),
		leaseUntil: time("lease_until"),
	},
	(t) => [
		uniqueIndex("invoice_ninja_binding_local").on(
			t.scopeKind,
			t.scopeId,
			t.resourceKind,
			t.localResourceId,
		),
		uniqueIndex("invoice_ninja_binding_remote").on(
			t.connectionId,
			t.resourceKind,
			t.remoteId,
		),
		check(
			"invoice_ninja_binding_scope",
			sql`${t.scopeKind} in ('user','tenant')`,
		),
		check(
			"invoice_ninja_binding_kind",
			sql`${t.resourceKind} in ('client','invoice')`,
		),
	],
);
export const invoiceNinjaClients = pgTable("invoice_ninja_client", {
	bindingId: uuid("binding_id")
		.primaryKey()
		.references(() => invoiceNinjaBindings.id),
	syncedAt: time("synced_at").notNull(),
});
export const invoiceNinjaInvoices = pgTable(
	"invoice_ninja_invoice",
	{
		bindingId: uuid("binding_id")
			.primaryKey()
			.references(() => invoiceNinjaBindings.id),
		number: varchar("number", { length: 128 }),
		status: varchar("status", { length: 12 }).notNull(),
		currency: varchar("currency", { length: 3 }),
		amount: varchar("amount", { length: 35 }),
		balance: varchar("balance", { length: 35 }),
		sourceUpdatedAt: time("source_updated_at"),
		syncedAt: time("synced_at").notNull(),
		deleted: boolean("deleted").notNull().default(false),
	},
	(t) => [
		check(
			"invoice_ninja_invoice_status",
			sql`${t.status} in ('draft','sent','partial','paid','cancelled','reversed','deleted','unknown')`,
		),
	],
);
export const invoiceNinjaOperations = pgTable(
	"invoice_ninja_operation",
	{
		id: uuid("id").primaryKey(),
		scopeKind: varchar("scope_kind", { length: 6 }).notNull(),
		scopeId: varchar("scope_id", { length: 128 }).notNull(),
		actorUserId: varchar("actor_user_id", { length: 128 }).notNull(),
		connectionId: varchar("connection_id", { length: 64 }).notNull(),
		kind: varchar("kind", { length: 24 }).notNull(),
		status: varchar("status", { length: 24 }).notNull(),
		bindingId: uuid("binding_id").references(() => invoiceNinjaBindings.id),
		callerKey: varchar("caller_key", { length: 128 }).notNull(),
		digest: varchar("digest", { length: 64 }).notNull(),
		intent: jsonb("intent"),
		remoteId: varchar("remote_id", { length: 128 }),
		createdAt: time("created_at").notNull(),
		updatedAt: time("updated_at").notNull(),
		firstDispatchAt: time("first_dispatch_at"),
		leaseToken: uuid("lease_token"),
		leaseUntil: time("lease_until"),
		revision: integer("revision").notNull().default(0),
		errorCode: varchar("error_code", { length: 24 }),
	},
	(t) => [
		uniqueIndex("invoice_ninja_operation_key").on(
			t.scopeKind,
			t.scopeId,
			t.connectionId,
			t.kind,
			t.callerKey,
		),
		index("invoice_ninja_operation_recovery").on(t.status, t.leaseUntil),
		check(
			"invoice_ninja_operation_status",
			sql`${t.status} in ('queued','dispatching','succeeded','failed','reconciliation_required','cancelled')`,
		),
		check(
			"invoice_ninja_operation_kind",
			sql`${t.kind} in ('create_draft','reconcile_client','reconcile_invoice')`,
		),
	],
);
export const invoiceNinjaInbox = pgTable(
	"invoice_ninja_inbox",
	{
		id: uuid("id").primaryKey(),
		connectionId: varchar("connection_id", { length: 64 }).notNull(),
		eventKind: varchar("event_kind", { length: 24 }).notNull(),
		bodySHA256: varchar("body_sha256", { length: 64 }).notNull(),
		remoteHint: varchar("remote_hint", { length: 128 }).notNull(),
		bindingId: uuid("binding_id").references(() => invoiceNinjaBindings.id),
		state: varchar("state", { length: 12 }).notNull(),
		receivedAt: time("received_at").notNull(),
		updatedAt: time("updated_at").notNull(),
		revision: integer("revision").notNull().default(0),
		leaseToken: uuid("lease_token"),
		leaseUntil: time("lease_until"),
		errorCode: varchar("error_code", { length: 24 }),
	},
	(t) => [
		uniqueIndex("invoice_ninja_receipt_identity").on(
			t.connectionId,
			t.eventKind,
			t.bodySHA256,
		),
		check(
			"invoice_ninja_inbox_state",
			sql`${t.state} in ('received','processing','processed','ignored','failed')`,
		),
	],
);

export const medusaBindings = pgTable(
	"medusa_binding",
	{
		id: uuid("id").primaryKey(),
		scopeKind: varchar("scope_kind", { length: 6 }).notNull(),
		scopeId: varchar("scope_id", { length: 128 }).notNull(),
		localResourceId: varchar("local_resource_id", { length: 128 }).notNull(),
		connectionId: varchar("connection_id", { length: 64 }).notNull(),
		resourceKind: varchar("resource_kind", { length: 7 }).notNull(),
		remoteId: varchar("remote_id", { length: 128 }).notNull(),
		createdAt: time("created_at").notNull(),
		retiredAt: time("retired_at"),
		revision: integer("revision").default(0).notNull(),
		leaseToken: uuid("lease_token"),
		leaseUntil: time("lease_until"),
	},
	(t) => [
		uniqueIndex("medusa_binding_remote_unique").on(
			t.connectionId,
			t.resourceKind,
			t.remoteId,
		),
		uniqueIndex("medusa_binding_local_active_unique")
			.on(t.scopeKind, t.scopeId, t.resourceKind, t.localResourceId)
			.where(sql`${t.retiredAt} is null`),
		check("medusa_binding_kind", sql`${t.resourceKind} in ('product','order')`),
		check("medusa_binding_scope", sql`${t.scopeKind} in ('user','tenant')`),
	],
);
export const medusaProjections = pgTable(
	"medusa_projection",
	{
		bindingId: uuid("binding_id")
			.primaryKey()
			.references(() => medusaBindings.id),
		value: jsonb("value").notNull(),
		createdAt: time("created_at").notNull(),
		syncedAt: time("synced_at").notNull(),
	},
	(t) => [
		index("medusa_projection_page_idx").on(
			t.createdAt.desc(),
			t.bindingId.desc(),
		),
	],
);
export const medusaOperations = pgTable(
	"medusa_operation",
	{
		id: uuid("id").primaryKey(),
		scopeKind: varchar("scope_kind", { length: 6 }).notNull(),
		scopeId: varchar("scope_id", { length: 128 }).notNull(),
		actorUserId: varchar("actor_user_id", { length: 128 }).notNull(),
		connectionId: varchar("connection_id", { length: 64 }).notNull(),
		kind: varchar("kind", { length: 32 }).notNull(),
		bindingId: uuid("binding_id").references(() => medusaBindings.id),
		callerKey: varchar("caller_key", { length: 128 }).notNull(),
		digest: varchar("digest", { length: 64 }).notNull(),
		intent: jsonb("intent").notNull(),
		status: varchar("status", { length: 24 }).notNull(),
		createdAt: time("created_at").notNull(),
		updatedAt: time("updated_at").notNull(),
		firstDispatchAt: time("first_dispatch_at"),
		attemptToken: uuid("attempt_token"),
		leaseUntil: time("lease_until"),
		revision: integer("revision").default(0).notNull(),
		errorCode: varchar("error_code", { length: 24 }),
		processed: integer("processed").default(0).notNull(),
		nextCursor: text("next_cursor"),
	},
	(t) => [
		uniqueIndex("medusa_operation_intent_unique").on(
			t.scopeKind,
			t.scopeId,
			t.connectionId,
			t.kind,
			t.callerKey,
		),
		check(
			"medusa_operation_kind",
			sql`${t.kind} in ('reconcile_product','reconcile_order','sync_product_page','sync_order_page')`,
		),
		check(
			"medusa_operation_status",
			sql`${t.status} in ('queued','dispatching','succeeded','failed','reconciliation_required','cancelled')`,
		),
	],
);
export const medusaInbox = pgTable(
	"medusa_inbox",
	{
		id: uuid("id").primaryKey(),
		connectionId: varchar("connection_id", { length: 64 }).notNull(),
		eventId: uuid("event_id").notNull(),
		bodySha256: varchar("body_sha256", { length: 64 }).notNull(),
		eventType: varchar("event_type", { length: 32 }).notNull(),
		conflictDigest: varchar("conflict_digest", { length: 64 }),
		reconcileAgain: boolean("reconcile_again").default(false).notNull(),
		bindingId: uuid("binding_id").references(() => medusaBindings.id),
		remoteHint: varchar("remote_hint", { length: 128 }),
		state: varchar("state", { length: 12 }).notNull(),
		receivedAt: time("received_at").notNull(),
		updatedAt: time("updated_at").notNull(),
		revision: integer("revision").default(0).notNull(),
		attemptToken: uuid("attempt_token"),
		leaseUntil: time("lease_until"),
		errorCode: varchar("error_code", { length: 24 }),
	},
	(t) => [
		uniqueIndex("medusa_inbox_event_unique").on(t.connectionId, t.eventId),
		check(
			"medusa_inbox_state",
			sql`${t.state} in ('received','processing','processed','ignored','failed')`,
		),
	],
);

export const fileUiFiles = pgTable(
	"file_ui_files",
	{
		id: text("id").primaryKey(),
		owner: text("owner").notNull(),
		key: text("object_key").notNull(),
		idempotencyKey: text("idempotency_key").notNull(),
		digest: text("digest").notNull(),
		fingerprint: text("fingerprint").notNull(),
		name: text("name").notNull(),
		type: text("type").notNull(),
		size: integer("size").notNull(),
		state: text("state").notNull(),
		revision: integer("revision").notNull(),
		writerStopped: boolean("writer_stopped").notNull(),
		createdAt: bigint("created_at", { mode: "number" }).notNull(),
	},
	(table) => [
		uniqueIndex("file_ui_owner_token").on(table.owner, table.idempotencyKey),
		uniqueIndex("file_ui_object_key").on(table.key),
		index("file_ui_owner_created").on(table.owner, table.createdAt),
	],
);
