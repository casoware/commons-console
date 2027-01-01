/** A choice that stays in this browser, as a store for `useSyncExternalStore`. */
export function remembered(key: string) {
	const listeners = new Set<() => void>();
	// Where the browser keeps nothing, it lasts as long as the page.
	let last = "";
	return {
		subscribe(changed: () => void) {
			listeners.add(changed);
			window.addEventListener("storage", changed);
			return () => {
				listeners.delete(changed);
				window.removeEventListener("storage", changed);
			};
		},
		read() {
			try {
				return localStorage.getItem(key) ?? last;
			} catch {
				return last;
			}
		},
		write(value: string) {
			last = value;
			try {
				localStorage.setItem(key, value);
			} catch {}
			for (const changed of listeners) changed();
		},
	};
}
