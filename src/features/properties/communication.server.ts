// The one choice about electronic communication: who is asked, what they answer
// and what still counts from before. Announcements and bills read the record.
// Nothing here concerns mail about an account, which is always sent.
import { and, desc, eq, type SQLWrapper, sql } from "drizzle-orm";
import { association } from "#/db/schema";
import {
	type Actor,
	inForce,
	verified,
} from "#/features/access/access-sql.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { mailName } from "../site/name.server";
import { type Database, ensure, today } from "./access.server";
import { defaultCommunicationText } from "./communication";
import { contactChoices as choices, people } from "./schema";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Choice = typeof choices.$inferSelect;
type Consent = Pick<
	Choice,
	"electronic" | "emailNotice" | "optionalNews" | "postal"
>;

/** The record of this person that counts now: the last one for these details. */
export const currentChoice = sql<boolean>`(${choices.personId}=${people.id} and ${choices.revision}=${people.revision} and ${choices.id}=(select max(latest.id) from contact_choice latest where latest.person_id=${people.id}))`;

/** All of it or nothing. */
export const consent = (electronic: boolean): Consent => ({
	electronic,
	emailNotice: electronic,
	optionalNews: electronic,
	postal: !electronic,
});
const nothing: Consent = {
	electronic: null,
	emailNotice: false,
	optionalNews: false,
	postal: false,
};
/**
 * What of an earlier record still holds for these contact details. A refusal
 * holds for any details. Consent was given for the address of its time.
 */
export const carried = (
	prior: Choice | undefined,
	revision: number,
): Consent =>
	prior && (prior.revision === revision || prior.electronic === false)
		? {
				electronic: prior.electronic,
				emailNotice: prior.emailNotice,
				optionalNews: prior.optionalNews,
				postal: prior.postal,
			}
		: nothing;
export const latestChoice = async (tx: Tx, personId: string) =>
	(
		await tx
			.select()
			.from(choices)
			.where(eq(choices.personId, personId))
			.orderBy(desc(choices.id))
			.limit(1)
	)[0] as Choice | undefined;

/** Adds the answer to the history. Everything else of the record stays. */
export async function recordAnswer(
	tx: Tx,
	person: { id: string; revision: number; email: string | null },
	electronic: boolean,
	createdBy: string,
) {
	ensure(
		!electronic || person.email,
		"Record an email address first. Without one, required mailings go by post.",
	);
	const prior = await latestChoice(tx, person.id);
	const same = prior?.revision === person.revision;
	if (same && prior.electronic === electronic) return prior.id;
	const [saved] = await tx
		.insert(choices)
		.values({
			personId: person.id,
			revision: person.revision,
			shareName: same && prior.shareName,
			shareEmail: same && prior.shareEmail,
			sharePhone: same && prior.sharePhone,
			shareAddress: same && prior.shareAddress,
			contactBy: same ? prior.contactBy : null,
			confirmedOn: same ? prior.confirmedOn : null,
			...consent(electronic),
			createdBy,
		})
		.returning({ id: choices.id });
	return saved.id;
}

/**
 * The person on the roster that this account belongs to: approved for a home of
 * theirs, or invited to one with the address on file, which signing in proved.
 * Only a current owner or occupant is asked anything. It is a choice of the
 * person, so it does not matter what they act for.
 */
const own = (a: Actor, personId: SQLWrapper) =>
	sql<boolean>`(${verified(a)} and exists(select 1 from home_invitation i
 join property_relationship r on r.id=i.relationship_id join property h on h.id=r.property_id and h.status='active'
 join person p on p.id=r.person_id join "user" u on u.id=i.user_id
 left join access_grant g on g.id=i.grant_id
 where i.user_id=${a.userId} and r.person_id=${personId} and i.revoked_at is null
 and r.starts_on<=${today} and (r.ends_on is null or r.ends_on>${today})
 and ((i.approved_at is not null and ${inForce("g")}) or (i.approved_at is null and i.expires_on>${today} and lower(u.email)=i.email and lower(p.email)=i.email))))`;
// No answer yet: none at all, or a yes for an address that has changed since.
const unanswered = (person: SQLWrapper, revision: SQLWrapper) =>
	sql<boolean>`not coalesce((select c.electronic is not null and (not c.electronic or c.revision=${revision}) from contact_choice c where c.person_id=${person} order by c.id desc limit 1),false)`;

/**
 * Whether the application asks this person before it opens. Without an address
 * on file there is nothing to agree to.
 */
export const asksCommunication = (a: Actor) =>
	sql<boolean>`exists(select 1 from person asked where asked.email is not null and ${own(a, sql`asked.id`)} and ${unanswered(sql`asked.id`, sql`asked.revision`)})`;

/** The wording of this installation, or the one that comes with it. */
export async function communicationWording(db: Pick<Database, "select">) {
	const [row] = await db
		.select({ text: association.communicationText })
		.from(association);
	return row?.text || defaultCommunicationText(await mailName(db));
}

export async function readCommunication(db: Database, a: Actor) {
	const rows = await db
		.select({
			email: people.email,
			electronic: choices.electronic,
			asked: unanswered(people.id, people.revision),
			// Each of these payments is announced by email first.
			automatic: sql<boolean>`exists(select 1 from payment_mandate m where m.user_id=${a.userId} and m.payer_id=${people.id} and m.cancelled_at is null and m.payment_method is not null)`,
		})
		.from(people)
		.leftJoin(
			choices,
			and(
				eq(choices.personId, people.id),
				sql`${choices.id}=(select max(latest.id) from contact_choice latest where latest.person_id=${people.id})`,
			),
		)
		.where(own(a, people.id))
		.orderBy(people.name, people.id);
	if (!rows.length) return null;
	return {
		text: await communicationWording(db),
		email: rows.find((row) => row.email)?.email ?? null,
		electronic: rows.some((row) => row.asked) ? null : rows[0].electronic,
		automatic: rows.some((row) => row.automatic),
	};
}

/** The answer of the person who is signed in, for everybody they are. */
export async function chooseCommunication(
	db: Database,
	a: Actor,
	electronic: boolean,
) {
	return db.transaction(async (tx) => {
		const mine = await tx
			.select({
				id: people.id,
				revision: people.revision,
				email: people.email,
			})
			.from(people)
			.where(own(a, people.id))
			.orderBy(people.id)
			.for("update");
		const able = mine.filter((person) => !electronic || person.email);
		ensure(able.length);
		for (const person of able) {
			await recordAnswer(tx, person, electronic, a.userId);
			await appendAuditEvent(tx, {
				action: "household.communication",
				actor: createAuditActor("user", a.userId),
				subject: createAuditSubject("person", person.id),
				metadata: { officeId: a.officeId ?? null, electronic },
			});
		}
	});
}
