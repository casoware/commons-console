import { type Icon, IconLock, IconUsers, IconWorld } from "@tabler/icons-react";
import { type Audience, audienceWords } from "./audience";

export const audienceIcons: Record<Audience, Icon> = {
	public: IconWorld,
	member: IconUsers,
	board: IconLock,
};
export const audienceInk: Record<Audience, string> = {
	public: "text-primary-ink",
	member: "text-chart-2",
	board: "text-muted-foreground",
};
/**
 * Who can open something, always with the same sign and colour. A ring means
 * that it is not the audience of the folder it is in.
 */
export function AudienceMark({
	audience,
	parent,
	word,
	className = "",
}: {
	audience: Audience;
	// Of the folder around it.
	parent?: Audience;
	// Shows the word too, not only when somebody points at the sign.
	word?: boolean;
	className?: string;
}) {
	const Mark = audienceIcons[audience];
	const { name, who } = audienceWords[audience];
	const differs = parent !== undefined && parent !== audience;
	const note = differs ? `. Its folder is ${audienceWords[parent].name}` : "";
	return (
		<span
			title={`${name}: ${who}${note}`}
			className={`inline-flex shrink-0 items-center gap-1.5 ${className}`}
		>
			<span
				className={`grid size-5 place-items-center rounded-full ${audienceInk[audience]} ${differs ? "ring-[1.5px] ring-current ring-inset" : ""}`}
			>
				<Mark size={differs ? 12 : 15} aria-hidden />
			</span>
			<span className={word ? "" : "sr-only"}>{name}</span>
			{differs && <span className="sr-only">, its folder is not</span>}
		</span>
	);
}
