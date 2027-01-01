import { type AddressInfo, createServer } from "node:net";

// A mail server that accepts everything and remembers each envelope. It sees
// what a real one would act on, so a message that reaches it has been sent.
export async function captureMail() {
	const envelopes: string[][] = [];
	const messages: string[] = [];
	let lines: string[] = [];
	const server = createServer((socket) => {
		let recipients: string[] = [];
		let data = false;
		let rest = "";
		socket.on("error", () => {});
		socket.write("220 capture\r\n");
		socket.on("data", (chunk) => {
			rest += chunk.toString("latin1");
			for (
				let end = rest.indexOf("\r\n");
				end >= 0;
				end = rest.indexOf("\r\n")
			) {
				const line = rest.slice(0, end);
				rest = rest.slice(end + 2);
				if (data) {
					if (line !== ".") {
						lines.push(line.replace(/^\./, ""));
						continue;
					}
					data = false;
					messages.push(lines.join("\r\n"));
					lines = [];
					envelopes.push(recipients);
					recipients = [];
					socket.write("250 stored\r\n");
				} else if (/^rcpt to:/i.test(line)) {
					recipients.push(line.match(/<(.*)>/)?.[1] ?? line);
					socket.write("250 ok\r\n");
				} else if (/^data/i.test(line)) {
					data = true;
					socket.write("354 go on\r\n");
				} else if (/^quit/i.test(line)) socket.end("221 bye\r\n");
				else socket.write("250 ok\r\n");
			}
		});
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	return {
		port: (server.address() as AddressInfo).port,
		envelopes,
		messages,
		close: () => new Promise((done) => server.close(done)),
	};
}
