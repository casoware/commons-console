// Splits an amount over others in proportion, to the cent. The cents that
// rounding leaves go to the largest remainders, the earlier one first.
export function shareFee(fee: number, amounts: number[]) {
	const whole = amounts.reduce((sum, n) => sum + BigInt(n), 0n);
	if (whole <= 0n) throw new RangeError("Nothing to share over.");
	const parts = amounts.map((amount, index) => {
		const exact = BigInt(fee) * BigInt(amount);
		return { index, cents: exact / whole, rest: exact % whole };
	});
	let left = BigInt(fee) - parts.reduce((sum, p) => sum + p.cents, 0n);
	for (const part of [...parts].sort(
		(a, b) => Number(b.rest - a.rest) || a.index - b.index,
	)) {
		if (!left) break;
		part.cents++;
		left--;
	}
	return parts.map((p) => Number(p.cents));
}
