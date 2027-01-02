import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { Filter, PageHeader, Toolbar } from "#/components/section";
import { button, secondary } from "../account/security";
import { Dialog } from "../documents/dialog";
import { willHold } from "../outbound/model";
import { displayDay } from "../ownership/model";
import { finder } from "./address";
import { type InviteState, obstacles, standings } from "./invite";
import { readInvitable, sendInvitations } from "./invite.functions";

type Data = NonNullable<Awaited<ReturnType<typeof readInvitable>>>;
type Row = Data["people"][number];
type Shown = InviteState | "all";
const id = (row: Row) => row.id;
const homes = (row: Row) => row.homes.map((home) => home.name).join(", ");
const columns: Column<Row>[] = [
	{
		title: "Name",
		value: (row) => row.name.toLowerCase(),
		show: (row) => row.name,
		opens: true,
	},
	{ title: "Email", value: (row) => row.email ?? "", wide: true },
	{ title: "Home", value: homes, wide: true },
	{
		title: "Status",
		value: (row) =>
			row.obstacle ? obstacles[row.obstacle] : standings[row.state],
		show: (row) => (
			<span className="whitespace-normal">
				{row.obstacle ? obstacles[row.obstacle] : standings[row.state]}
			</span>
		),
	},
];
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
const messages = (n: number) =>
	`${n} ${n === 1 ? "invitation" : "invitations"}`;

/**
 * Who can get an account, and sends the invitations. The server lists and
 * accepts only people with a current home.
 */
export function InvitePeople() {
	const client = useQueryClient();
	const router = useRouter();
	const { data, isError } = useQuery({
		queryKey: ["invitable"],
		queryFn: () => readInvitable(),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	const [shown, setShown] = useState<Shown>("ready");
	const [search, setSearch] = useState("");
	const [picked, setPicked] = useState<string[]>([]);
	const [asking, setAsking] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [outcome, setOutcome] =
		useState<Awaited<ReturnType<typeof sendInvitations>>>();
	if (isError) return <p role="alert">This list is unavailable.</p>;
	if (!data) return <p role="status">Loading people…</p>;
	const found = finder(search);
	const rows = data.people.filter(
		(row) =>
			(shown === "all" || row.state === shown) &&
			found(row.name, row.email, ...row.homes.map((home) => home.name)),
	);
	const offered = rows.filter((row) => row.state === "ready").map(id);
	// Nobody is chosen whom the filter hides.
	const chosen = picked.filter((one) => offered.includes(one));
	const held = rows.filter((row) => row.held && chosen.includes(row.id)).length;
	const count = (state: Shown) =>
		data.people.filter((row) => state === "all" || row.state === state).length;
	async function send(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		const expiresOn = String(new FormData(event.currentTarget).get("expires"));
		setBusy(true);
		setError("");
		try {
			setOutcome(await sendInvitations({ data: { ids: chosen, expiresOn } }));
			setPicked([]);
			setAsking(false);
		} catch {
			setError(
				"Could not confirm that everything was sent. Close this and look at the list before you try again.",
			);
		} finally {
			await client.invalidateQueries({ queryKey: ["invitable"] });
			await router.invalidate();
			setBusy(false);
		}
	}
	return (
		<section className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
			<PageHeader>
				<button
					type="button"
					className={button}
					disabled={!chosen.length}
					onClick={() => {
						setError("");
						setAsking(true);
					}}
				>
					{chosen.length ? `Invite ${people(chosen.length)}` : "Invite"}
				</button>
			</PageHeader>
			<output aria-live="polite" className="block empty:hidden">
				{outcome && (
					<div className="space-y-2 rounded-lg border border-l-4 border-l-primary p-3">
						<p>
							{[
								`${messages(outcome.sent)} sent.`,
								outcome.held &&
									willHold(outcome.held).replace("will be", "are"),
								outcome.unconfirmed &&
									`${messages(outcome.unconfirmed)} recorded, but the message could not be sent. Send it again under Accounts.`,
							]
								.filter(Boolean)
								.join(" ")}
						</p>
						{outcome.refused.length > 0 && (
							<ul className="list-disc pl-5">
								{outcome.refused.map((row) => (
									<li key={`${row.name} ${row.reason}`}>
										{row.name}: {row.reason}
									</li>
								))}
							</ul>
						)}
					</div>
				)}
			</output>
			<Toolbar label="People to invite" className="gap-3 pb-2">
				<input
					type="search"
					className="field min-h-9 min-w-0 flex-1 basis-48 sm:max-w-md"
					aria-label="Find a name, address or home"
					placeholder="Find a name, address or home"
					value={search}
					onChange={(event) => setSearch(event.target.value)}
				/>
				<Filter
					label="Show"
					value={shown}
					onChange={setShown}
					choices={[
						...(Object.keys(standings) as InviteState[]).map((state) => ({
							id: state as Shown,
							label: standings[state],
							count: count(state),
						})),
						{
							id: "all",
							label: "Everyone with a current home",
							count: count("all"),
						},
					]}
				/>
			</Toolbar>
			{offered.length > 0 && (
				<label className="block">
					<input
						type="checkbox"
						checked={chosen.length === offered.length}
						onChange={(event) => setPicked(event.target.checked ? offered : [])}
					/>{" "}
					Choose all {offered.length} who can be invited
				</label>
			)}
			<Listing
				label="People to invite"
				rows={rows}
				columns={columns}
				id={id}
				empty={
					shown === "ready" && !search
						? "Nobody is left to invite."
						: "No matching people."
				}
				pick={{
					ids: chosen,
					change: setPicked,
					can: (row) => row.state === "ready",
					name: (row) => row.name,
				}}
				detail={(row) => (
					<article className="surface space-y-2">
						<h2 className="font-semibold">{row.name}</h2>
						<p>{row.email ?? "No email address"}</p>
						<ul>
							{row.homes.map((home) => (
								<li key={home.name}>
									{home.name} · {home.role}
								</li>
							))}
						</ul>
						<p>
							{row.obstacle
								? `${obstacles[row.obstacle]}.`
								: standings[row.state]}
							{row.invitedOn && ` Last invited ${displayDay(row.invitedOn)}.`}
						</p>
						<Link
							to="/app/properties"
							search={{ view: "people" }}
							state={{ record: row.id }}
							className="underline"
						>
							Open the person
						</Link>
					</article>
				)}
			/>
			{asking && (
				<Dialog
					title={`Invite ${people(chosen.length)}`}
					close={() => !busy && setAsking(false)}
				>
					<form onSubmit={send} className="space-y-4">
						<p>
							{messages(chosen.length)}, one to each person for all of their
							homes, to the address on file.
						</p>
						{held > 0 && (
							<p role="status" className="border-l-4 border-l-primary pl-3">
								{willHold(held, chosen.length)}
							</p>
						)}
						<label className="block font-medium">
							Expires at the start of
							<input
								type="date"
								name="expires"
								required
								min={data.today}
								defaultValue={data.until}
								className="field mt-1 block min-h-10 w-full"
							/>
						</label>
						{error && (
							<p role="alert" className="text-destructive">
								{error}
							</p>
						)}
						<div className="flex flex-wrap items-center gap-4">
							<button type="submit" className={button} disabled={busy}>
								{busy ? "Sending…" : `Send ${messages(chosen.length)}`}
							</button>
							<button
								type="button"
								className={secondary}
								disabled={busy}
								onClick={() => setAsking(false)}
							>
								Cancel
							</button>
						</div>
					</form>
				</Dialog>
			)}
		</section>
	);
}
