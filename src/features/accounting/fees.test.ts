import { expect, it } from "vitest";
import { shareFee } from "./fees";

it("shares a fee to the cent", () => {
	expect(shareFee(100, [1, 1, 1])).toEqual([34, 33, 33]);
	expect(shareFee(1190, [20000, 20000])).toEqual([595, 595]);
	expect(shareFee(1, [1, 99999])).toEqual([0, 1]);
	const amounts = [12345, 1, 1286742750677284, 333];
	expect(shareFee(987654321, amounts).reduce((a, b) => a + b)).toBe(987654321);
	expect(() => shareFee(1, [0])).toThrow();
});
