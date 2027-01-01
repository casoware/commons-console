export const button =
	"inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border bg-card px-2.5 py-1 text-sm font-medium hover:bg-muted disabled:opacity-50";
export const primary =
	"inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-1 text-sm font-medium text-primary-foreground disabled:opacity-50";
export const plain = "underline underline-offset-4 disabled:opacity-50";
export const count = (n: number, one: string, many = `${one}s`) =>
	`${n} ${n === 1 ? one : many}`;
export const day = (value: string | Date) =>
	new Date(value).toLocaleDateString("en-US", {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
/** A date without a time, such as the first day in effect. */
export const date = (value: string) => day(`${value}T12:00:00`);
