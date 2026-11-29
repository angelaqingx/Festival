import { createSignal } from "solid-js";

const storageKey = "festival:high-contrast";
const theme = "high-contrast";

export function restoreHighContrastTheme() {
	try {
		if (window.localStorage.getItem(storageKey) === theme) {
			document.documentElement.classList.add(theme);
		}
	} catch {
		// The switch still works when storage is unavailable.
	}
}

export function ThemeToggle() {
	const [enabled, setEnabled] = createSignal(
		globalThis.document?.documentElement?.classList.contains(theme) ?? false,
	);

	function toggle() {
		const next = !enabled();
		document.documentElement.classList.toggle(theme, next);
		setEnabled(next);
		try {
			if (next) window.localStorage.setItem(storageKey, theme);
			else window.localStorage.removeItem(storageKey);
		} catch {
			// Keep the current selection even if it cannot be saved.
		}
	}

	return (
		<button
			type="button"
			class="parent-header-button theme-toggle"
			role="switch"
			aria-label="High contrast"
			aria-checked={enabled()}
			onClick={toggle}
		>
			<span aria-hidden="true">
				<span class="theme-toggle-label-prefix">High </span>Contrast
			</span>
			<span class="theme-toggle-track" aria-hidden="true" />
		</button>
	);
}
