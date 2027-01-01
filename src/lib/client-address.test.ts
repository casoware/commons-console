import { expect, it } from "vitest";
import { arrivedSecurely, clientAddress } from "./client-address.server";

const from = (ip: string | undefined, headers: Record<string, string> = {}) =>
	Object.assign(
		new Request("http://127.0.0.1:3000/", { headers: new Headers(headers) }),
		{ ip },
	);
const forwarded = (value: string) => ({ "x-forwarded-for": value });

it("ignores every forwarded header without a trusted proxy", () => {
	const claims: Record<string, string>[] = [
		{},
		forwarded("203.0.113.9"),
		{ ...forwarded("203.0.113.9, 203.0.113.10"), "x-real-ip": "203.0.113.9" },
		{ forwarded: "for=203.0.113.9", "cf-connecting-ip": "203.0.113.9" },
	];
	for (const headers of claims)
		expect(clientAddress(from("192.0.2.1", headers), 0)).toBe("192.0.2.1");
	expect(clientAddress(from(undefined, forwarded("203.0.113.9")), 0)).toBe(
		null,
	);
});

it("takes the entry the outermost trusted proxy added, whatever a visitor sent", () => {
	const proxy = "10.0.0.2";
	for (const claim of ["", "203.0.113.9, ", "a, b, 198.51.100.1, ", ", , "])
		expect(clientAddress(from(proxy, forwarded(`${claim}192.0.2.7`)), 1)).toBe(
			"192.0.2.7",
		);
	expect(
		clientAddress(
			from(proxy, forwarded("203.0.113.9, 192.0.2.7, 10.0.0.3")),
			2,
		),
	).toBe("192.0.2.7");
	// Past the proxy, or a proxy that forwards nothing usable.
	for (const value of ["192.0.2.7", "unknown, 10.0.0.3", "<script>, 10.0.0.3"])
		expect(clientAddress(from(proxy, forwarded(value)), 2)).toBe(proxy);
	expect(clientAddress(from(proxy), 1)).toBe(proxy);
});

it("writes one address in one way and counts an IPv6 network once", () => {
	const name = (ip: string) => clientAddress(from(ip), 0);
	expect(name("::ffff:192.0.2.1")).toBe("192.0.2.1");
	expect(name("::FFFF:C000:0201")).toBe("192.0.2.1");
	expect(name("2001:DB8:1:2:3:4:5:6")).toBe("2001:db8:1:2::");
	expect(name("2001:0db8:0001:0002::1")).toBe("2001:db8:1:2::");
	expect(name("2001:db8::1")).toBe("2001:db8:0:0::");
	expect(name("::1")).toBe("0:0:0:0::");
	expect(name("fe80::1%eth0")).toBe("fe80:0:0:0::");
	expect(name("not an address")).toBe(null);
});

it("believes HTTPS only from a trusted proxy and only for a known address", () => {
	const origins = ["https://console.example.test"];
	const request = (host: string, proto = "https") =>
		from("10.0.0.2", {
			host: "app:3000",
			"x-forwarded-host": host,
			"x-forwarded-proto": proto,
		});
	expect(arrivedSecurely(request("console.example.test"), origins, 1)).toBe(
		true,
	);
	expect(arrivedSecurely(request("console.example.test"), origins, 0)).toBe(
		false,
	);
	expect(
		arrivedSecurely(request("console.example.test", "https, http"), origins, 1),
	).toBe(false);
	expect(
		arrivedSecurely(request("console.example.test", "http"), origins, 1),
	).toBe(false);
	expect(arrivedSecurely(request("other.example.test"), origins, 1)).toBe(
		false,
	);
});
