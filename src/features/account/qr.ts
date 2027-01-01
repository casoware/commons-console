// QR codes for authenticator setup keys. The key must not leave the browser,
// so no image service, and no installed package draws them. Byte mode, error
// correction level M, versions 1 to 15: up to 412 bytes. ISO/IEC 18004.

const eccPerBlock = [
	10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24,
];
const blockCounts = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];

// Arithmetic in the field GF(2^8) with the polynomial 0x11d.
const exp: number[] = [];
const log: number[] = [];
for (let i = 0, x = 1; i < 255; i++) {
	exp[i] = x;
	log[x] = i;
	x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const times = (a: number, b: number) =>
	a && b ? exp[(log[a] + log[b]) % 255] : 0;

function remainder(data: number[], degree: number) {
	let divisor = [1];
	for (let i = 0; i < degree; i++) {
		const next = [...divisor, 0];
		for (let j = 0; j < divisor.length; j++)
			next[j + 1] ^= times(divisor[j], exp[i]);
		divisor = next;
	}
	const rest = [...data, ...new Array<number>(degree).fill(0)];
	for (let i = 0; i < data.length; i++) {
		const factor = rest[i];
		for (let j = 0; j < divisor.length; j++)
			rest[i + j] ^= times(divisor[j], factor);
	}
	return rest.slice(data.length);
}

function alignment(version: number) {
	if (version === 1) return [];
	const count = Math.floor(version / 7) + 2;
	const last = version * 4 + 10;
	const step = Math.ceil((last - 6) / (count - 1) / 2) * 2;
	return [
		6,
		...Array.from(
			{ length: count - 1 },
			(_, i) => last - (count - 2 - i) * step,
		),
	];
}
function capacity(version: number) {
	const marks = Math.floor(version / 7) + 2;
	let modules = (16 * version + 128) * version + 64;
	if (version > 1) modules -= (25 * marks - 10) * marks - 55;
	if (version > 6) modules -= 36;
	return Math.floor(modules / 8);
}
const masks: ((x: number, y: number) => boolean)[] = [
	(x, y) => (x + y) % 2 === 0,
	(_, y) => y % 2 === 0,
	(x) => x % 3 === 0,
	(x, y) => (x + y) % 3 === 0,
	(x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
	(x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
	(x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
	(x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function codewords(text: string) {
	const bytes = [...new TextEncoder().encode(text)];
	const version =
		eccPerBlock.findIndex((ecc, i) => {
			const room = capacity(i + 1) - ecc * blockCounts[i];
			return bytes.length + (i + 1 < 10 ? 2 : 3) <= room;
		}) + 1;
	if (!version) throw new Error("Text too long for a QR code");
	const ecc = eccPerBlock[version - 1];
	const blocks = blockCounts[version - 1];
	const total = capacity(version);
	const room = total - ecc * blocks;
	const bits: number[] = [];
	const put = (value: number, length: number) => {
		for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
	};
	put(4, 4);
	put(bytes.length, version < 10 ? 8 : 16);
	for (const byte of bytes) put(byte, 8);
	put(0, Math.min(4, room * 8 - bits.length));
	while (bits.length % 8) bits.push(0);
	const data: number[] = [];
	for (let i = 0; i < bits.length; i += 8)
		data.push(Number.parseInt(bits.slice(i, i + 8).join(""), 2));
	for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);

	// The later blocks take one more data byte when the division is uneven.
	const short = Math.floor(room / blocks);
	const shortBlocks = blocks - (room % blocks);
	const parts: { data: number[]; ecc: number[] }[] = [];
	for (let i = 0, at = 0; i < blocks; i++) {
		const size = short + (i < shortBlocks ? 0 : 1);
		const block = data.slice(at, at + size);
		at += size;
		parts.push({ data: block, ecc: remainder(block, ecc) });
	}
	const result: number[] = [];
	for (let i = 0; i <= short; i++)
		for (const part of parts)
			if (i < part.data.length) result.push(part.data[i]);
	for (let i = 0; i < ecc; i++)
		for (const part of parts) result.push(part.ecc[i]);
	return { version, result };
}

function penalty(grid: boolean[][]) {
	const size = grid.length;
	let score = 0;
	const finder = ["10111010000", "00001011101"];
	for (const lines of [grid, grid.map((_, i) => grid.map((row) => row[i]))])
		for (const line of lines) {
			const text = line.map(Number).join("");
			for (const run of text.match(/0{5,}|1{5,}/g) ?? [])
				score += run.length - 2;
			for (const pattern of finder)
				for (
					let at = text.indexOf(pattern);
					at >= 0;
					at = text.indexOf(pattern, at + 1)
				)
					score += 40;
		}
	let dark = 0;
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			if (grid[y][x]) dark++;
			if (
				y &&
				x &&
				grid[y][x] === grid[y - 1][x] &&
				grid[y][x] === grid[y][x - 1] &&
				grid[y][x] === grid[y - 1][x - 1]
			)
				score += 3;
		}
	return score + Math.floor(Math.abs((dark * 20) / size ** 2 - 10)) * 10;
}

/** Rows of modules. True is dark. The quiet zone is not included. */
export function qrModules(text: string): boolean[][] {
	const { version, result } = codewords(text);
	const size = version * 4 + 17;
	const grid = Array.from({ length: size }, () =>
		new Array<boolean>(size).fill(false),
	);
	const fixed = Array.from({ length: size }, () =>
		new Array<boolean>(size).fill(false),
	);
	const set = (x: number, y: number, dark: boolean) => {
		if (x < 0 || y < 0 || x >= size || y >= size) return;
		grid[y][x] = dark;
		fixed[y][x] = true;
	};
	for (let i = 0; i < size; i++) {
		set(6, i, i % 2 === 0);
		set(i, 6, i % 2 === 0);
	}
	const ring = (x: number, y: number, radius: number, light: number[]) => {
		for (let dy = -radius; dy <= radius; dy++)
			for (let dx = -radius; dx <= radius; dx++)
				set(
					x + dx,
					y + dy,
					!light.includes(Math.max(Math.abs(dx), Math.abs(dy))),
				);
	};
	ring(3, 3, 4, [2, 4]);
	ring(size - 4, 3, 4, [2, 4]);
	ring(3, size - 4, 4, [2, 4]);
	const marks = alignment(version);
	const last = marks.length - 1;
	marks.forEach((x, i) => {
		marks.forEach((y, j) => {
			const corner =
				(i === 0 && j === 0) ||
				(i === 0 && j === last) ||
				(i === last && j === 0);
			if (!corner) ring(x, y, 2, [1]);
		});
	});
	// Level M is 00, so the format data is the mask number.
	const format = (mask: number) => {
		let rest = mask;
		for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
		const bits = ((mask << 10) | rest) ^ 0x5412;
		const bit = (i: number) => ((bits >>> i) & 1) === 1;
		for (let i = 0; i < 15; i++) {
			// Beside the top left finder, skipping the timing patterns.
			if (i < 8) set(8, i < 6 ? i : i + 1, bit(i));
			else set(i === 8 ? 7 : 14 - i, 8, bit(i));
			// Split between the other two finders.
			if (i < 8) set(size - 1 - i, 8, bit(i));
			else set(8, size - 15 + i, bit(i));
		}
		set(8, size - 8, true);
	};
	format(0);
	if (version > 6) {
		let rest = version;
		for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
		const bits = (version << 12) | rest;
		for (let i = 0; i < 18; i++) {
			const dark = ((bits >>> i) & 1) === 1;
			const a = size - 11 + (i % 3);
			const b = Math.floor(i / 3);
			set(a, b, dark);
			set(b, a, dark);
		}
	}
	// Columns in pairs from the right, alternating upward and downward.
	let index = 0;
	for (let right = size - 1, upward = true; right > 0; right -= 2) {
		if (right === 6) right--;
		for (let step = 0; step < size; step++) {
			const y = upward ? size - 1 - step : step;
			for (const x of [right, right - 1]) {
				if (fixed[y][x]) continue;
				grid[y][x] =
					(((result[index >>> 3] ?? 0) >>> (7 - (index & 7))) & 1) === 1;
				index++;
			}
		}
		upward = !upward;
	}
	let best: { score: number; grid: boolean[][] } | undefined;
	const drawn = grid.map((row) => [...row]);
	masks.forEach((mask, number) => {
		for (let y = 0; y < size; y++)
			for (let x = 0; x < size; x++)
				grid[y][x] = fixed[y][x] ? drawn[y][x] : drawn[y][x] !== mask(x, y);
		format(number);
		const score = penalty(grid);
		if (!best || score < best.score)
			best = { score, grid: grid.map((row) => [...row]) };
	});
	if (!best) throw new Error("Unable to draw the QR code");
	return best.grid;
}

/** One SVG path on a grid with the required quiet zone of four modules. */
export function qrPath(text: string) {
	const modules = qrModules(text);
	return {
		size: modules.length + 8,
		path: modules
			.flatMap((row, y) =>
				row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : "")),
			)
			.join(""),
	};
}
