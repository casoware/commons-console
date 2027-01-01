import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { EvidenceKind } from "./input";

// Test data. Adds the smallest record that refers to a version. The records
// have no full history behind them, so foreign keys and triggers are off here.
export async function attach(
	pool: pg.Pool,
	kind: EvidenceKind,
	version: string,
	by: string,
	{
		propertyId = randomUUID() as string,
		officeId = null as string | null,
		targetId = "",
		grantId = randomUUID() as string,
	} = {},
) {
	const id = randomUUID();
	const rows: Record<EvidenceKind, [string, unknown[]][]> = {
		recovery: [
			[
				"insert into account_recovery(target_id,custodian_id,grant_id,evidence_id,factor_id,address_digest,token_digest,expires_at) values ($1,$2,$3,$4,'x','x',$5,now()+interval '30 minutes')",
				[targetId, by, grantId, version, id],
			],
		],
		property: [
			[
				"insert into property_record(id,property_id,kind,summary,occurred_on,document_version_id,created_by) values ($1,$2,'evidence','Sample','2024-01-01',$3,$4)",
				[id, propertyId, version, by],
			],
		],
		journal: [
			[
				"insert into journal_entry(id,source_type,source_id,line_count,fingerprint,kind,currency,period_id,accounting_date,reference,evidence_version_id,actor_id) values ($1,'entry',$1::uuid::text,2,'x','general','USD',$2,'2024-01-01','Sample',$3,$4)",
				[id, randomUUID(), version, by],
			],
		],
		statement: [
			[
				"insert into bank_reconciliation(id,actor_id,digest,bank_id,starts_on,ends_on,statement,snapshot,evidence_id) values ($1,$2,'x',$3,'2024-01-01','2024-01-31','{\"matches\":[]}','{}',$4)",
				[id, by, randomUUID(), version],
			],
		],
		invoice: [
			[
				"insert into invoice(id,actor_id,fund_id,payer_id,issue_date,items,installments,total_cents,snapshot,fingerprint,attachment_id) values ($1,$2,$3,$3,'2024-01-01','[]','[]',100,'{}',$1::uuid::text,$4)",
				[id, by, randomUUID(), version],
			],
		],
		proxy: [
			[
				"insert into vote_proxy(seat_id,created_by,grantor_id,holder_name,received_at,evidence_id) values ($1,$2,$1,'Sample',now(),$3)",
				[randomUUID(), by, version],
			],
		],
		contact: [
			[
				"insert into correspondence(property_id,channel,evidence_id,occurred,direction,contact,summary,actor_id) values ($1,'postal',$2,'2024-01-01','incoming','Sample','Sample',$3)",
				[propertyId, version, by],
			],
		],
		task: [
			[
				"insert into office_task(id,title,year,office_id,created_by) values ($1,$1::uuid::text,2024,$2,$3)",
				[id, officeId, by],
			],
			[
				"insert into office_task_update(task_id,status,note,evidence_id,created_by) values ($1,'complete','Sample',$2,$3)",
				[id, version, by],
			],
		],
		matter: [
			[
				"insert into matter(id,title,kind,sensitivity,summary,office_id,actor_id) values ($1,'Sample','other','officers','',$2,$3)",
				[id, officeId, by],
			],
			[
				"insert into matter_entry(id,matter_id,kind,occurred_on,body,actor_id) values ($1,$1,'note','2024-01-01','Sample',$2)",
				[id, by],
			],
			[
				"insert into matter_file(entry_id,version_id) values ($1,$2)",
				[id, version],
			],
		],
		certificate: [
			[
				"insert into vote_certificate(contest_id,totals,issued,returned,spoiled,abstained,tellers,procedure,counted_at,evidence_id,created_by) values ($1,'{1,0}',1,1,0,0,'[]','Sample',now(),$2,$3)",
				[id, version, by],
			],
		],
	};
	const client = await pool.connect();
	try {
		await client.query("set session_replication_role=replica");
		for (const [text, values] of rows[kind]) await client.query(text, values);
	} finally {
		await client.query("set session_replication_role=origin");
		client.release();
	}
}
