import nodemailer from "nodemailer";
import type { Credentials } from "./credentials.server";

export const openSmtp = (login: Credentials["smtp"]) =>
	nodemailer.createTransport({
		host: login.host,
		port: login.port,
		secure: login.security === "tls",
		requireTLS: login.security === "starttls",
		auth: { user: login.user, pass: login.password },
		forceAuth: true,
		disableFileAccess: true,
		disableUrlAccess: true,
		logger: false,
		debug: false,
		connectionTimeout: 10000,
		greetingTimeout: 10000,
		socketTimeout: 30000,
		dnsTimeout: 5000,
	});
