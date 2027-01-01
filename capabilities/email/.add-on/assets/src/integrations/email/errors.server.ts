import type { EmailError } from "@formless63/smtp-email";

// The error comes from the SMTP package. It carries a safe code and never the
// answer of the mail server, so it can be logged and stored.
export { EmailError, emailError } from "@formless63/smtp-email";
export type EmailErrorCode = EmailError["code"];
