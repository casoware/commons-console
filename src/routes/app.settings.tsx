import { IconBuildingCommunity } from "@tabler/icons-react";
import {
	createFileRoute,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { z } from "zod";
import { PageHeader, Section } from "#/components/section";
import { SaveBar, Setting } from "#/components/settings";
import { button } from "#/features/account/security";
import {
	acceptAdministration,
	readSettings,
	saveSettings,
} from "#/features/association/association.functions";
import { logoLimit, settings } from "#/features/association/settings";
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
const group = "min-w-0 max-w-4xl";
const hints: Partial<Record<(typeof views)[number], string>> = {
	notices:
		"What a new account starts with. People who are here already keep what they have. To change them, choose them under Accounts and apply these defaults.",
	mail: "Applies to all mail from this installation, including scheduled mail and sign-in messages. Other messages are held under Operations. A superuser always receives mail.",
	shared:
		"Addresses that more than one person reads, for example a group or a role mailbox. Inviting one asks for a confirmation first.",
	requests:
		"These slow down robots and password guessing. A network is one internet address. Everybody in a building can share it.",
};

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
		<section className="space-y-3">
			<PageHeader hint={hints[view]} />
			<form
				key={data.revision}
				className="min-w-0"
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
					<Setting label="Legal name">
						<input
							className="field w-full"
							defaultValue={data.legalName}
							name="legalName"
							required
							maxLength={240}
						/>
					</Setting>
					<Setting label="Display name">
						<input
							className="field w-full"
							defaultValue={data.displayName}
							name="displayName"
							required
							maxLength={120}
						/>
					</Setting>
					<Setting
						label="Logo"
						note="PNG up to 256 KB and 2048 pixels per side"
						group
					>
						<span className="flex flex-wrap items-center gap-3">
							{data.hasLogo && (
								<>
									<img
										src={`/api/association-logo?v=${data.revision}`}
										width="40"
										height="40"
										alt="Association logo"
										className="size-10 object-contain"
									/>
									<label>
										<input type="checkbox" name="remove" /> Remove logo
									</label>
								</>
							)}
							<input
								className="field min-w-0 flex-1 truncate text-xs"
								type="file"
								accept="image/png"
								name="image"
								aria-label="Logo"
							/>
						</span>
					</Setting>
				</fieldset>
				<fieldset
					disabled={busy || !ready}
					className={group}
					data-part="correspondence"
					hidden={view !== "correspondence"}
				>
					<Setting label="Contact address">
						<textarea
							rows={3}
							className="field w-full"
							defaultValue={data.contactAddress}
							name="contactAddress"
							maxLength={500}
						/>
					</Setting>
					<Setting label="Remittance address">
						<textarea
							rows={3}
							className="field w-full"
							defaultValue={data.remittanceAddress}
							name="remittanceAddress"
							maxLength={500}
						/>
					</Setting>
					<Setting label="Contact email">
						<input
							type="email"
							className="field w-full"
							defaultValue={data.contactEmail}
							name="contactEmail"
							maxLength={254}
						/>
					</Setting>
					<Setting
						label="What people read beside the choice about email"
						hint="Shown at the first sign-in and in the account. Clear it to go back to the usual wording."
					>
						<textarea
							className="field w-full"
							name="communicationText"
							maxLength={communicationLimit}
							rows={6}
							defaultValue={data.communicationText}
						/>
					</Setting>
					<Setting
						label="Officers for correspondence"
						note="Each title and name on a separate line"
						hint="This list grants no access."
					>
						<textarea
							className="field w-full"
							name="officerDirectory"
							maxLength={2000}
							rows={3}
							defaultValue={data.officerDirectory}
						/>
					</Setting>
				</fieldset>
				<fieldset
					disabled={busy || !ready}
					className={group}
					data-part="defaults"
					hidden={view !== "defaults"}
				>
					<Setting label="Time zone">
						<input
							required
							className="field w-full"
							name="timezone"
							defaultValue={data.timezone}
							maxLength={80}
						/>
					</Setting>
					<Setting
						label="Annual assessment per home (USD)"
						hint="Leave unconfirmed terms blank. Saving does not issue invoices, send notices or charge anyone."
					>
						<input
							inputMode="decimal"
							className="field w-full"
							placeholder="Unconfirmed"
							name="assessment"
							defaultValue={data.assessment}
						/>
					</Setting>
					<Setting label="Issue date">
						<input
							className="field w-full"
							type="date"
							name="issueDate"
							defaultValue={data.issueDate}
						/>
					</Setting>
					<Setting label="Due date">
						<input
							className="field w-full"
							type="date"
							name="dueDate"
							defaultValue={data.dueDate}
						/>
					</Setting>
				</fieldset>
				<SaveBar
					label="Save settings"
					busy={busy}
					disabled={!ready}
					message={message}
				/>
			</form>
			{view === "notices" && <NoticeDefaults />}
			{view === "mail" && <MailLimits />}
			{view === "shared" && <SharedAddresses />}
			{view === "requests" && <RequestLimits />}
		</section>
	);
}
