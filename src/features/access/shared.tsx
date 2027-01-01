/** Shown after the server answered that the address is a shared one. */
export const SharedCheck = () => (
	<label className="block min-w-0 text-sm sm:col-span-2">
		<input type="checkbox" name="shared" value="on" required /> Use this shared
		address anyway
	</label>
);
