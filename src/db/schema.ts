import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	boolean,
	check,
	date,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { properties } from "../features/properties/schema";
import { tsvector, weightedSearchVector } from "../integrations/search/schema";

export {
	bankAccounts,
	bankBalances,
	bankFeed,
	bankMatches,
	bankTransactions,
	budgetRevisions,
	clearanceEvents,
	feedExceptions,
	processorFees,
	statementImports,
	statementRows,
} from "../features/accounting/finance-schema";
export {
	fiscalPeriods,
	funds,
	journalEntries,
	journalLines,
	ledgerAccounts,
	postingMappings,
} from "../features/accounting/schema";

export const user = pgTable(
	"user",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		email: text("email").notNull().unique(),
		twoFactorEnabled: boolean("two_factor_enabled").default(false).notNull(),
		emailVerified: boolean("email_verified").default(false).notNull(),
		// The password came from an emailed link and no other factor has backed it
		// since. Until then it proves no more than access to the mailbox.
		passwordByMail: boolean("password_by_mail").default(false).notNull(),
		image: text("image"),
		lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
		// An administrator closed the account. Its address moves to closedAddress,
		// and email holds a placeholder nobody can receive mail at. Everything that
		// looks an account up by address then finds none, exactly as for an address
		// that never had one.
		closedAt: timestamp("closed_at", { withTimezone: true }),
		closedAddress: text("closed_address"),
		closedReason: text("closed_reason"),
		createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		check(
			"user_closed",
			sql`num_nulls(${t.closedAt},${t.closedAddress},${t.closedReason}) in (0,3)`,
		),
	],
);

export const session = pgTable(
	"session",
	{
		id: text("id").primaryKey(),
		expiresAt: timestamp("expires_at", {
			mode: "date",
			withTimezone: true,
		}).notNull(),
		token: text("token").notNull().unique(),
		createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		factorVerified: boolean("factor_verified").default(false).notNull(),
		// What the first step of this sign-in proved. Empty for earlier sessions.
		signedInBy: text("signed_in_by", { enum: ["email", "password", "social"] }),
		// The last emailed code, link or second factor accepted in this session.
		verifiedAt: timestamp("verified_at", { mode: "date", withTimezone: true }),
		// In their personal account, somebody with rights beyond a home sees those
		// unless they chose their home. It changes what the screens show and gives
		// or takes no right.
		asHomeowner: boolean("as_homeowner").default(false).notNull(),
		ipAddress: text("ip_address"),
		userAgent: text("user_agent"),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [index("session_user_idx").on(table.userId)],
);

export const twoFactor = pgTable(
	"two_factor",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		secret: text("secret").notNull(),
		backupCodes: text("backup_codes").notNull(),
		verified: boolean("verified").notNull().default(false),
		failedVerificationCount: integer("failed_verification_count")
			.notNull()
			.default(0),
		lockedUntil: timestamp("locked_until", { withTimezone: true }),
	},
	(table) => [
		uniqueIndex("two_factor_user_idx").on(table.userId),
		index("two_factor_secret_idx").on(table.secret),
	],
);

export const account = pgTable(
	"account",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id").notNull(),
		providerId: text("provider_id").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		accessToken: text("access_token"),
		refreshToken: text("refresh_token"),
		idToken: text("id_token"),
		accessTokenExpiresAt: timestamp("access_token_expires_at", {
			mode: "date",
			withTimezone: true,
		}),
		refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
			mode: "date",
			withTimezone: true,
		}),
		scope: text("scope"),
		password: text("password"),
		createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		uniqueIndex("account_provider_identity_idx").on(
			table.providerId,
			table.accountId,
		),
		index("account_user_idx").on(table.userId),
	],
);

export const verification = pgTable(
	"verification",
	{
		id: text("id").primaryKey(),
		identifier: text("identifier").notNull(),
		value: text("value").notNull(),
		expiresAt: timestamp("expires_at", {
			mode: "date",
			withTimezone: true,
		}).notNull(),
		createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [index("verification_identifier_idx").on(table.identifier)],
);

// Used only by the integration examples in fixtures/projects.
export const projects = pgTable(
	"project",
	{
		searchVector: tsvector("search_vector").generatedAlwaysAs(
			weightedSearchVector(sql`"name"`, sql`"description"`),
		),
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		description: text("description"),
		ownerId: text("owner_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		index("project_owner_updated_idx").on(table.ownerId, table.updatedAt),
		index("project_search_vector_idx").using("gin", table.searchVector),
	],
);

export { auditEvents } from "../integrations/audit-log/schema";
export { authorizationAssignments } from "../integrations/authorization/schema";
export { transfers } from "../integrations/import-export/schema";
export { notifications } from "../integrations/notifications/schema";
export {
	stripeBindings,
	stripeInbox,
	stripeOperations,
	stripeProjections,
} from "../integrations/stripe/schema";

// The top of the library counts as a place like any folder.
const place = (folder: AnyPgColumn) =>
	sql`coalesce(${folder}, '00000000-0000-0000-0000-000000000000'::uuid)`;
// The tree of the library. Everything about who sees what is in the audience of
// the folder and the releases of the documents. Nothing is worked out from the
// folder above, so moving a folder or a document never changes who can open it.
export const documentFolders = pgTable(
	"document_folder",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		parentId: uuid("parent_id").references(
			(): AnyPgColumn => documentFolders.id,
		),
		name: text("name").notNull(),
		// The part of the address that names this folder.
		slug: text("slug").notNull(),
		// Who can see that the folder exists. A committee can become one more value
		// here, with a column for its office as in document_release.
		audience: text("audience", { enum: ["public", "member", "board"] })
			.default("board")
			.notNull(),
		// The order among the folders beside it. Equal numbers go by name.
		position: integer("position").default(0).notNull(),
		// The category of a document that is added here.
		category: text("category").default("other").notNull(),
		// Empty for the folders that came with the installation.
		createdBy: text("created_by").references(() => user.id),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		uniqueIndex("document_folder_address").on(place(t.parentId), t.slug),
		check(
			"document_folder_audience",
			sql`${t.audience} in ('public','member','board')`,
		),
		check(
			"document_folder_names",
			sql`btrim(${t.name})<>'' and ${t.slug}<>'' and ${t.parentId} is distinct from ${t.id}`,
		),
	],
);

export const documents = pgTable(
	"document",
	{
		id: uuid("id").primaryKey(),
		// Its place in the tree. Without one it is at the top of the library.
		folderId: uuid("folder_id").references(() => documentFolders.id),
		// What everybody who can open it sees, whichever version that is. Each
		// version keeps the name of its own file. Evidence has neither.
		name: text("name"),
		slug: text("slug"),
		searchVector: tsvector("search_vector").generatedAlwaysAs(
			sql`to_tsvector('simple', coalesce("name", ''))`,
		),
		createdBy: text("created_by")
			.notNull()
			.references(() => user.id),
		createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 })
			.defaultNow()
			.notNull(),
		currentVersion: integer("current_version").notNull(),
		// The office that added a library document. The board opens and changes every
		// document. A committee with a right to do so reaches the ones it added.
		officeId: uuid("office_id").references(() => offices.id),
		// Evidence for one kind of record. It is not library material: the right
		// to see the record opens it, and no library right does.
		evidence: text("evidence", {
			enum: [
				"recovery",
				"property",
				"journal",
				"statement",
				"invoice",
				"proxy",
				"contact",
				"task",
				"matter",
				"certificate",
			],
		}),
		// Evidence from before it followed its record. Only the accounts in
		// document_access can open it until a superuser lets it follow.
		held: boolean("held").default(false).notNull(),
	},
	(t) => [
		uniqueIndex("document_address").on(place(t.folderId), t.slug),
		check(
			"document_place",
			sql`(${t.name} is null)=(${t.slug} is null) and (${t.evidence} is null or (${t.name} is null and ${t.folderId} is null))`,
		),
		index("document_name_idx").using("gin", t.searchVector),
		index("document_held_idx").on(t.evidence).where(sql`${t.held}`),
		check(
			"document_evidence",
			sql`${t.evidence} is null or (${t.evidence} in ('recovery','property','journal','statement','invoice','proxy','contact','task','matter','certificate') and ${t.officeId} is null)`,
		),
		index("document_office_idx").on(t.officeId),
		index("document_updated_idx").on(t.updatedAt, t.id),
		index("document_creator_idx").on(t.createdBy),
		check("document_current_version_positive", sql`${t.currentVersion} > 0`),
	],
);

// Where something in the library was before it got another name or another place,
// so that an old address still leads to it.
export const documentAliases = pgTable(
	"document_alias",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		parentId: uuid("parent_id").references(() => documentFolders.id, {
			onDelete: "cascade",
		}),
		slug: text("slug").notNull(),
		folderId: uuid("folder_id").references(() => documentFolders.id, {
			onDelete: "cascade",
		}),
		documentId: uuid("document_id").references(() => documents.id),
	},
	(t) => [
		uniqueIndex("document_alias_address").on(place(t.parentId), t.slug),
		index("document_alias_folder_idx").on(t.folderId),
		index("document_alias_document_idx").on(t.documentId),
		check(
			"document_alias_target",
			sql`num_nonnulls(${t.folderId}, ${t.documentId})=1`,
		),
	],
);

// Earlier releases recorded the uploader's personal access here. Nothing adds
// to it now. It matters only for documents still marked as held.
export const documentAccess = pgTable(
	"document_access",
	{
		documentId: uuid("document_id")
			.notNull()
			.references(() => documents.id),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		canAppend: boolean("can_append").default(false).notNull(),
		grantedAt: timestamp("granted_at", { withTimezone: true, precision: 3 })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		uniqueIndex("document_access_user_idx").on(t.userId, t.documentId),
		index("document_access_document_idx").on(t.documentId),
	],
);

export const documentVersions = pgTable(
	"document_version",
	{
		id: uuid("id").primaryKey(),
		documentId: uuid("document_id")
			.notNull()
			.references(() => documents.id),
		version: integer("version").notNull(),
		createdBy: text("created_by")
			.notNull()
			.references(() => user.id),
		// The office its author acted in. Empty for a personal board or
		// administrator grant, and for versions saved before it was recorded.
		officeId: uuid("office_id").references(() => offices.id),
		createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
			.defaultNow()
			.notNull(),
		storageKey: text("storage_key").notNull(),
		name: text("name").notNull(),
		contentType: text("content_type").notNull(),
		byteCount: integer("byte_count").notNull(),
		sha256: text("sha256").notNull(),
		category: text("category").notNull().default("other"),
		folder: text("folder").notNull().default(""),
		effectiveOn: date("effective_on"),
		expiresOn: date("expires_on"),
		remindOn: date("remind_on"),
		remindedAt: timestamp("reminded_at", { withTimezone: true }),
		searchVector: tsvector("search_vector").generatedAlwaysAs(
			weightedSearchVector(sql`"name"`, sql`"category" || ' ' || "folder"`),
		),
	},
	(t) => [
		index("document_version_search_idx").using("gin", t.searchVector),
		index("document_version_remind_idx")
			.on(t.remindOn)
			.where(sql`${t.remindedAt} is null`),
		check(
			"document_version_dates",
			sql`(${t.expiresOn} is null or ${t.effectiveOn} is null or ${t.expiresOn}>${t.effectiveOn}) and
 (${t.remindOn} is null or (${t.expiresOn} is not null and ${t.remindOn}<${t.expiresOn}))`,
		),
		uniqueIndex("document_version_number_idx").on(t.documentId, t.version),
		uniqueIndex("document_version_key_idx").on(t.storageKey),
		index("document_version_creator_idx").on(t.createdBy),
		check("document_version_positive", sql`${t.version} > 0`),
		check("document_version_bytes_positive", sql`${t.byteCount} > 0`),
	],
);

export const association = pgTable(
	"association",
	{
		singleton: boolean("singleton").primaryKey().default(true),
		administratorId: text("administrator_id")
			.notNull()
			.references(() => user.id),
		acceptedAt: timestamp("accepted_at", { withTimezone: true }),
		revision: integer("revision").notNull().default(0),
		legalName: text("legal_name"),
		displayName: text("display_name"),
		logoKey: text("logo_key"),
		contactAddress: text("contact_address"),
		contactEmail: text("contact_email"),
		remittanceAddress: text("remittance_address"),
		timezone: text("timezone").notNull().default("America/New_York"),
		fiscalEndMonth: integer("fiscal_end_month"),
		fiscalEndDay: integer("fiscal_end_day"),
		officerDirectory: text("officer_directory"),
		noticeChannels: text("notice_channels").array().notNull().default([]),
		assessmentCents: integer("assessment_cents"),
		issueDate: date("issue_date"),
		dueDate: date("due_date"),
	},
	(t) => [
		check("association_singleton", sql`${t.singleton}`),
		check(
			"association_fiscal",
			sql`(${t.fiscalEndMonth} IS NULL AND ${t.fiscalEndDay} IS NULL) OR
 (${t.fiscalEndMonth} IS NOT NULL AND ${t.fiscalEndDay} IS NOT NULL AND make_date(2001,${t.fiscalEndMonth},${t.fiscalEndDay}) IS NOT NULL)`,
		),
		check(
			"association_billing",
			sql`${t.assessmentCents}>0 AND ${t.issueDate}<=${t.dueDate}`,
		),
	],
);

export const offices = pgTable(
	"office",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		title: text("title").unique().notNull(),
		kind: text("kind", { enum: ["officer", "committee"] }).notNull(),
	},
	(t) => [check("office_kind", sql`${t.kind} in ('officer','committee')`)],
);

export const sessionOffice = pgTable(
	"session_office",
	{
		sessionId: text("session_id")
			.primaryKey()
			.references(() => session.id, { onDelete: "cascade" }),
		// Empty: the session acts for every office the person holds. Nothing in the
		// application names one office here. Without a row the session acts for the
		// personal account.
		officeId: uuid("office_id").references(() => offices.id),
	},
	(t) => [index("session_office_idx").on(t.officeId)],
);

function intervalColumns() {
	return {
		id: uuid("id").primaryKey().defaultRandom(),
		startsAt: timestamp("starts_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		endsAt: timestamp("ends_at", { withTimezone: true }),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
	};
}
// A date that somebody expects an end on. It is information: passing it takes
// nothing away. It asks for a decision, and `remindedAt` says when people were
// last asked. Only `endsAt` and `revokedAt`, which a person sets, end access.
const expectation = () => ({
	expectedEnd: timestamp("expected_end", { withTimezone: true }),
	remindedAt: timestamp("reminded_at", { withTimezone: true }),
});

export const officeTerms = pgTable(
	"office_term",
	{
		...intervalColumns(),
		...expectation(),
		// The term that this one takes over from. It ends when this one starts.
		replacesId: uuid("replaces_id").references(
			(): AnyPgColumn => officeTerms.id,
		),
		officeId: uuid("office_id")
			.notNull()
			.references(() => offices.id),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
	},
	(t) => [
		check(
			"office_term_interval",
			sql`${t.endsAt} is null or ${t.endsAt}>${t.startsAt}`,
		),
		check("office_term_expected", sql`${t.expectedEnd}>${t.startsAt}`),
		index("term_office_idx").on(t.officeId, t.startsAt),
		index("term_user_idx").on(t.userId, t.officeId),
	],
);

export const accessGrants = pgTable(
	"access_grant",
	{
		...intervalColumns(),
		...expectation(),
		userId: text("user_id").references(() => user.id),
		officeId: uuid("office_id").references(() => offices.id),
		role: text("role").notNull(),
		action: text("action").notNull(),
		propertyId: text("property_id"),
		mailboxId: text("mailbox_id"),
	},
	(t) => [
		check(
			"access_interval",
			sql`${t.endsAt} is null or ${t.endsAt}>${t.startsAt}`,
		),
		check(
			"access_subject",
			sql`case
 when ${t.role}='visitor' then ${t.userId} is null and ${t.officeId} is null and ${t.action}='site.view'
 when ${t.role} in ('officer','committee') then ${t.officeId} is not null and ${t.userId} is null
 when ${t.role} in ('administrator','board','resident','owner','accountant') then ${t.userId} is not null and ${t.officeId} is null
 else false end`,
		),
		check("access_expected", sql`${t.expectedEnd}>${t.startsAt}`),
		check("access_scope", sql`num_nonnulls(${t.propertyId},${t.mailboxId})<=1`),
		check(
			"access_readonly",
			sql`${t.role}!='accountant' or ${t.action} in ('accounting.view','accounting.export','vendors.view','payables.view','custody.export')`,
		),
		check(
			"access_manage",
			sql`${t.action}!='access.manage' or (${t.role}='administrator' and ${t.endsAt} is null and ${t.mailboxId} is null and ${t.propertyId} is null)`,
		),
		check(
			"access_accounts",
			sql`${t.action} not like 'accounts.%' or (${t.role}='administrator' and ${t.mailboxId} is null and ${t.propertyId} is null)`,
		),
		index("grant_user_action_idx").on(t.userId, t.action),
		index("grant_office_action_idx").on(t.officeId, t.action),
		index("grant_property_idx").on(t.propertyId),
		index("grant_mailbox_idx").on(t.mailboxId),
	],
);

export const delegations = pgTable(
	"delegation",
	{
		...intervalColumns(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		grantId: uuid("grant_id")
			.notNull()
			.references(() => accessGrants.id),
		termId: uuid("term_id")
			.notNull()
			.references(() => officeTerms.id),
	},
	(t) => [
		check(
			"delegate_interval",
			sql`${t.endsAt} is not null and ${t.endsAt}>${t.startsAt}`,
		),
		index("delegate_user_idx").on(t.userId, t.grantId),
		index("delegate_term_idx").on(t.termId),
		index("delegate_grant_idx").on(t.grantId),
	],
);
export * from "../features/properties/schema";

export const documentReleases = pgTable(
	"document_release",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		versionId: uuid("version_id")
			.notNull()
			.references(() => documentVersions.id),
		audience: text("audience", {
			// New releases go to the public, to members or to one household. The
			// others are from before, and stay open until somebody withdraws them.
			enum: [
				"public",
				"member",
				"household",
				"board",
				"committee",
				"officer",
				"individual",
			],
		}).notNull(),
		recipientId: text("recipient_id").references(() => user.id),
		// The home that one document is shared with.
		propertyId: uuid("property_id").references(
			(): AnyPgColumn => properties.id,
		),
		// Limits a committee or officer release to one office. Empty means all.
		audienceOfficeId: uuid("audience_office_id").references(() => offices.id),
		approvedAt: timestamp("approved_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		approvedBy: text("approved_by")
			.notNull()
			.references(() => user.id),
		approvedOfficeId: uuid("approved_office_id").references(() => offices.id),
		publishedAt: timestamp("published_at", { withTimezone: true }),
		publishedBy: text("published_by").references(() => user.id),
		publishedOfficeId: uuid("published_office_id").references(() => offices.id),
		withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
		withdrawnBy: text("withdrawn_by").references(() => user.id),
		withdrawnOfficeId: uuid("withdrawn_office_id").references(() => offices.id),
		// Given when an office withdraws a release of a document it does not keep.
		withdrawnReason: text("withdrawn_reason"),
	},
	(t) => [
		check(
			"release_withdrawn_reason",
			sql`${t.withdrawnReason} is null or (${t.withdrawnAt} is not null and btrim(${t.withdrawnReason})<>'')`,
		),
		check(
			"release_office",
			sql`${t.audienceOfficeId} is null or ${t.audience} in ('committee','officer')`,
		),
		index("release_version_idx").on(t.versionId, t.audience),
		index("release_recipient_idx").on(t.recipientId),
		index("release_property_idx").on(t.propertyId),
		check(
			"release_scope",
			sql`${t.audience} in ('public','member','household','board','committee','officer','individual')
 and (${t.audience}='individual')=(${t.recipientId} is not null) and (${t.audience}='household')=(${t.propertyId} is not null)`,
		),
		check(
			"release_state",
			sql`(${t.publishedBy} is null)=(${t.publishedAt} is null) and (${t.withdrawnBy} is null)=(${t.withdrawnAt} is null)`,
		),
	],
);
export * from "../features/access/preset-schema";
export * from "../features/account/recovery-schema";
export * from "../features/account/throttle-schema";
export * from "../features/billing/schema";
export * from "../features/communications/schema";
export * from "../features/correspondence/schema";
export * from "../features/custody/schema";
export * from "../features/forms/schema";
export * from "../features/mail/schema";
export * from "../features/matters/schema";
export * from "../features/meetings/schema";
export * from "../features/migration/schema";
export * from "../features/notifications/schema";
export * from "../features/operations/schema";
export * from "../features/outbound/schema";
export * from "../features/ownership/schema";
export * from "../features/payments/schema";
export * from "../features/personal/schema";
export * from "../features/properties/merge-schema";
export * from "../features/properties/transfer-schema";
export * from "../features/protection/schema";
export * from "../features/reports/schema";
export * from "../features/site/schema";
export * from "../features/vendors/schema";
export * from "../features/voting/schema";
