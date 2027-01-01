import { type EmailConfig, validateEmailConfig } from "@formless63/smtp-email";

export {
	type EmailAddress,
	type EmailConfig,
	validateEmailConfig,
} from "@formless63/smtp-email";

export function resolveEmailConfig(
	env: NodeJS.ProcessEnv = process.env,
): EmailConfig {
	return validateEmailConfig({
		host: env.SMTP_HOST ?? "",
		port: Number(env.SMTP_PORT),
		security: env.SMTP_SECURITY as EmailConfig["security"],
		...(env.SMTP_USER ? { user: env.SMTP_USER } : {}),
		...(env.SMTP_PASSWORD ? { password: env.SMTP_PASSWORD } : {}),
		from: {
			address: env.EMAIL_FROM_ADDRESS ?? "",
			...(env.EMAIL_FROM_NAME ? { name: env.EMAIL_FROM_NAME } : {}),
		},
		...(env.EMAIL_REPLY_TO_ADDRESS || env.EMAIL_REPLY_TO_NAME
			? {
					replyTo: {
						address: env.EMAIL_REPLY_TO_ADDRESS ?? "",
						...(env.EMAIL_REPLY_TO_NAME
							? { name: env.EMAIL_REPLY_TO_NAME }
							: {}),
					},
				}
			: {}),
		maxRecipients: Number(env.EMAIL_MAX_RECIPIENTS || 50),
	});
}
