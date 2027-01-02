import { IconBuildingCommunity } from "@tabler/icons-react";
import {
	createFileRoute,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { z } from "zod";
import { PageHeader, Section } from "#/components/section";
import { button, input } from "#/features/account/security";
import {
	acceptAdministration,
	readSettings,
	saveSettings,
} from "#/features/association/association.functions";
import { channels, logoLimit, settings } from "#/features/association/settings";
import { MailLimits, SharedAddresses } from "#/features/outbound/settings";
import { NoticeDefaults } from "#/features/personal/defaults";
import { communicationLimit } from "#/features/properties/communication";
import { RequestLimits } from "#/features/protection/settings";

// The first three are one form, which saves them together.
const together = ["identity", "correspondence", "defaults"] as const;
const views = [...together, "notices", "mail", "shared", "requests"] as const;
export const Route = createFileRoute("/app/settings")({
	component: SettingsPage,
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
	}),
	loader: async () => readSettings(),
	gcTime: 0,
	preload: false,
});
const group = "grid min-w-0 gap-4 sm:grid-cols-2 [&[hidden]]:hidden";
const field = "block min-w-0 text-sm font-medium";
const hint = "text-sm text-muted-foreground sm:col-span-2";

async function encodeLogo(file: File) {
	if (file.size > logoLimit || file.type !== "image/png") return null;
	const image = await createImageBitmap(file);
	try {
		if (image.width > 2048 || image.height > 2048) return null;
		const bytes = new Uint8Array(await file.arrayBuffer());
		let raw = "";
		for (const byte of bytes) raw += String.fromCharCode(byte);
		return btoa(raw);
	} finally {
		image.close();
	}
}
function SettingsPage() {
	const { view = "identity" } = Route.useSearch();
	return (
		<Section at={view}>
			<Settings view={view} />
		</Section>
	);
}
function Settings({ view }: { view: (typeof views)[number] }) {
	const navigate = useNavigate();
	const { administration, user } = Route.useRouteContext();
	const data = Route.useLoaderData();
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const [ready, setReady] = useState(false);
	useEffect(() => setReady(true), []);
	const [message, setMessage] = useState("");
	const status = (
		<output aria-live="polite" className="text-sm">
			{message}
		</output>
	);
	async function accept() {
		setBusy(true);
		try {
			if (!(await acceptAdministration())) throw new Error();
			await router.invalidate();
		} catch {
			setMessage("Could not accept. Refresh and check your access.");
		} finally {
			setBusy(false);
		}
	}
	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!data || busy) return;
		// A field that is wrong may stand on another part of this form.
		const wrong = [
			...event.currentTarget.querySelectorAll<HTMLInputElement>(
				"input,textarea",
			),
		].find((one) => !one.checkValidity());
		if (wrong) {
			const at = together.find(
				(name) =>
					name === wrong.closest<HTMLElement>("[data-part]")?.dataset.part,
			);
			if (at && at !== view)
				await navigate({ to: "/app/settings", search: { view: at } });
			wrong.reportValidity();
			return;
		}
		const form = new FormData(event.currentTarget);
		const file = form.get("image");
		setBusy(true);
		setMessage("");
		try {
			const logo =
				file instanceof File && file.size
					? await encodeLogo(file).catch(() => null)
					: form.has("remove")
						? "remove"
						: "keep";
			if (!logo) {
				setMessage("Choose a PNG up to 256 KB and 2048 pixels per side.");
				return;
			}
			form.delete("image");
			form.delete("remove");
			const result = settings.safeParse({
				...Object.fromEntries(form),
				logo,
				revision: data.revision,
				noticeChannels: form.getAll("noticeChannels"),
			});
			if (!result.success) {
				setMessage(result.error.issues[0].message);
				return;
			}
			if (!(await saveSettings({ data: result.data }))) {
				setMessage(
					"Settings changed or your access ended. Reload before editing again.",
				);
				return;
			}
			await router.invalidate();
			setMessage("Settings saved.");
		} catch {
			setMessage(
				"Could not confirm your changes. Reload and check before trying again.",
			);
		} finally {
			setBusy(false);
		}
	}
	if (!data)
		return administration === "pending" ? (
			<section className="surface max-w-xl space-y-4">
				<IconBuildingCommunity size={32} aria-hidden />
				<h1 className="text-2xl font-semibold">Accept administration</h1>
				<p className="break-words">
					You were nominated as the superuser. Accept to manage association
					settings as {user.name} ({user.email}).
				</p>
				<button
					type="button"
					disabled={busy || !ready}
					onClick={accept}
					className={button}
				>
					Accept the superuser role
				</button>
				{status}
			</section>
		) : (
			<p>Settings unavailable.</p>
		);
	return (
		<section className="space-y-5">
			<PageHeader />
			<form
				key={data.revision}
				className="min-w-0 space-y-5"
				hidden={!together.some((name) => name === view)}
				noValidate
				onSubmit={save}
			>
				<fieldset
					disabled={busy || !ready}
					className={group}
					data-part="identity"
					hidden={view !== "identity"}
				>
					<label className={field}>
						Legal name
						<input
							className={input}
							defaultValue={data.legalName}
							name="legalName"
							required
							maxLength={240}
						/>
					</label>
					<label className={field}>
						Display name
						<input
							className={input}
							defaultValue={data.displayName}
							name="displayName"
							required
							maxLength={120}
						/>
					</label>
					<label className={field}>
						Logo · PNG up to 256 KB
						<input
							className={`${input} truncate text-xs`}
							type="file"
							accept="image/png"
							name="image"
						/>
					</label>
					{data.hasLogo && (
						<div className="flex flex-wrap items-center gap-3">
							<img
								src={`/api/association-logo?v=${data.revision}`}
								width="64"
								height="64"
								alt="Association logo"
								className="size-16 rounded-md border object-contain"
							/>
							<label className={field}>
								<input type="checkbox" name="remove" /> Remove logo
							</label>
						</div>
					)}
				</fieldset>
				<fieldset
					disabled={busy || !ready}
					className={group}
					data-part="correspondence"
					hidden={view !== "correspondence"}
				>
					<label className={field}>
						Contact address
						<textarea
							rows={3}
							className={input}
							defaultValue={data.contactAddress}
							name="contactAddress"
							maxLength={500}
						/>
					</label>
					<label className={field}>
						Remittance address
						<textarea
							rows={3}
							className={input}
							defaultValue={data.remittanceAddress}
							name="remittanceAddress"
							maxLength={500}
						/>
					</label>
					<label className={field}>
						Contact email
						<input
							type="email"
							className={input}
							defaultValue={data.contactEmail}
							name="contactEmail"
							maxLength={254}
						/>
					</label>
					<fieldset className="space-y-2">
						<legend className={field}>Notice channels</legend>
						<div className="flex flex-wrap gap-3">
							{channels.map((channel) => (
								<label className="text-sm" key={channel}>
									<input
										type="checkbox"
										name="noticeChannels"
										value={channel}
										defaultChecked={data.noticeChannels.includes(channel)}
									/>{" "}
									{channel}
								</label>
							))}
						</div>
					</fieldset>
					<label className={`${field} sm:col-span-2`}>
						What people read beside the choice about email
						<textarea
							className={input}
							name="communicationText"
							maxLength={communicationLimit}
							rows={6}
							defaultValue={data.communicationText}
						/>
						<span className="font-normal text-muted-foreground">
							Shown at the first sign-in and in the account. Clear it to go back
							to the usual wording.
						</span>
					</label>
					<label className={`${field} sm:col-span-2`}>
						Officers for correspondence
						<textarea
							className={input}
							name="officerDirectory"
							maxLength={2000}
							rows={3}
							defaultValue={data.officerDirectory}
						/>
						<span className="font-normal text-muted-foreground">
							List each title and name on a separate line. This list grants no
							access.
						</span>
					</label>
				</fieldset>
				<fieldset
					disabled={busy || !ready}
					className={group}
					data-part="defaults"
					hidden={view !== "defaults"}
				>
					<label className={field}>
						Time zone
						<input
							required
							className={input}
							name="timezone"
							defaultValue={data.timezone}
							maxLength={80}
						/>
					</label>
					<label className={field}>
						Fiscal year end (MM-DD)
						<input
							className={input}
							placeholder="Unconfirmed"
							name="fiscalEnd"
							defaultValue={data.fiscalEnd}
							maxLength={5}
						/>
					</label>
					<label className={`${field} sm:col-span-2`}>
						Annual assessment per home (USD)
						<input
							inputMode="decimal"
							className={input}
							placeholder="Unconfirmed"
							name="assessment"
							defaultValue={data.assessment}
						/>
					</label>
					<label className={field}>
						Issue date
						<input
							className={`${input} min-w-0`}
							type="date"
							name="issueDate"
							defaultValue={data.issueDate}
						/>
					</label>
					<label className={field}>
						Due date
						<input
							className={`${input} min-w-0`}
							type="date"
							name="dueDate"
							defaultValue={data.dueDate}
						/>
					</label>
					<p className={hint}>
						Leave unconfirmed terms blank. Saving does not issue invoices, send
						notices or charge anyone.
					</p>
				</fieldset>
				<div className="flex flex-wrap items-center gap-4">
					{status}
					<button
						type="submit"
						disabled={busy || !ready}
						className={`${button} ml-auto`}
					>
						{busy ? "Saving…" : "Save settings"}
					</button>
				</div>
			</form>
			{view === "notices" && <NoticeDefaults />}
			{view === "mail" && <MailLimits />}
			{view === "shared" && <SharedAddresses />}
			{view === "requests" && <RequestLimits />}
		</section>
	);
}
