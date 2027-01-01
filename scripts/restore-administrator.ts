// Operator-only. See docs/ACCOUNT-RECOVERY.md before running this.
import { z } from "zod";
import { db } from "../src/db";
import {
	RestoreError,
	restoreAdministrator,
} from "../src/features/access/restore.server";
import { changeMail, deliverMail } from "../src/features/account/mail.server";
import { closeApplicationEmail } from "../src/lib/email.server";

try {
	let input = "";
	for await (const chunk of process.stdin) {
		input += chunk;
		if (input.length > 4096) throw new Error();
	}
	const values = z
		.strictObject({
			email: z.email(),
			reason: z.string().trim().min(10).max(500),
			removeAuthenticator: z.boolean().optional(),
			force: z.boolean().optional(),
		})
		.parse(JSON.parse(input));
	const { email, others } = await restoreAdministrator(db, values);
	console.info(
		"Administrator access restored. Open the sign-in page and enter the account’s email address.",
	);
	// The change stands even when the mail server is the thing that is broken.
	const sent = await Promise.allSettled([
		deliverMail(changeMail(email, "restored")),
		...others.map((to) =>
			deliverMail(changeMail(to, "restored for another account")),
		),
	]);
	if (sent.some((result) => result.status === "rejected"))
		console.error(
			"Not every administrator could be told by email. Tell them yourself.",
		);
} catch (error) {
	console.error(
		error instanceof RestoreError
			? error.message
			: "Could not restore. Check the input, which needs an email and a reason of at least 10 characters, and the database settings.",
	);
	process.exitCode = 1;
} finally {
	closeApplicationEmail();
	await db.$client.end();
}
