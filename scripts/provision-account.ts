// Operator-only. The recipient sets a password via email, then enrolls a factor.
import { z } from "zod";
import { db } from "../src/db";
import { MailHeld, withMail } from "../src/features/account/mail.server";
import { provision } from "../src/features/association/provision.server";
import { auth } from "../src/lib/auth";
import { closeApplicationEmail } from "../src/lib/email.server";

try {
	let input = "";
	for await (const chunk of process.stdin) {
		input += chunk;
		if (input.length > 4096) throw new Error();
	}
	const values = z
		.object({
			name: z.string().trim().min(1).max(120),
			email: z.email().toLowerCase(),
			administrator: z.literal(true).optional(),
		})
		.strict()
		.parse(JSON.parse(input));
	await provision(db,values);
	await withMail(() =>
		auth.api.requestPasswordReset({ body: { email: values.email } }),
	);
	console.info("Password setup requested. Check the recipient’s mailbox.");
} catch (error) {
	console.error(
		error instanceof MailHeld
			? "The account is ready. Its setup email was held, because mail is limited to allowed addresses. An administrator can allow the address in Settings. Then run this again."
			: "Could not provision. Check name, email, SMTP and database settings. The administrator can be nominated only once. To resend setup, omit administrator.",
	);
	process.exitCode = 1;
} finally {
	closeApplicationEmail();
	await db.$client.end();
}
