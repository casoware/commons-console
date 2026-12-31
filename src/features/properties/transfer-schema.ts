import {
	date,
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { offices, user } from "#/db/schema";
import { properties, propertyRelationships } from "./schema";
export type Outstanding = {
	open: { invoice: string; remaining: number }[];
	credits: { payer: string; fund: string; cents: string }[];
	pending: string[];
};
export const titleChanges = pgTable(
	"title_change",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		propertyId: uuid("property_id")
			.notNull()
			.references(() => properties.id),
		effective: date("effective").notNull(),
		reason: text("reason").notNull(),
		followup: text("followup").notNull(),
		balances: jsonb("balances").$type<Outstanding>().notNull(),
		welcome: text("welcome").notNull(),
		documents: uuid("documents").array().notNull(),
		actorId: text("actor_id")
			.notNull()
			.references(() => user.id),
		officeId: uuid("office_id").references(() => offices.id),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [index("title_property").on(t.propertyId, t.effective)],
);
export const titleParticipants = pgTable(
	"title_participant",
	{
		transferId: uuid("transfer_id")
			.notNull()
			.references(() => titleChanges.id),
		relationshipId: uuid("relationship_id")
			.notNull()
			.references(() => propertyRelationships.id),
		role: text("role", { enum: ["incoming", "outgoing"] }).notNull(),
	},
	(t) => [
		uniqueIndex("title_participant_once").on(t.relationshipId, t.role),
		index("title_change_participants").on(t.transferId),
	],
);
