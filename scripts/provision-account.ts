// Operator-only. The recipient sets a password via email, then enrolls a factor.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "../src/db";
import { user } from "../src/db/schema";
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
		})
		.strict()
		.parse(JSON.parse(input));
	await db
		.insert(user)
		.values({ ...values, id: randomUUID() })
		.onConflictDoNothing({ target: user.email });
	await auth.api.requestPasswordReset({ body: { email: values.email } });
	console.info("Password setup requested. Check the recipient’s mailbox.");
} catch {
	console.error(
		"Could not provision account. Supply name and email as JSON on stdin and check SMTP and database configuration.",
	);
	process.exitCode = 1;
} finally {
	closeApplicationEmail();
	await db.$client.end();
}
