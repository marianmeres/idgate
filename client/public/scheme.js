// Sets the dark scheme before the first paint: the one chosen in this browser, or the
// system's when none is. `src/main.ts` goes on from what this leaves on the root element.
(() => {
	let chosen = null;
	try {
		chosen = localStorage.getItem("idgate:color-scheme");
	} catch {
		// The browser keeps nothing for this page, so nothing is chosen.
	}
	const isDark =
		chosen === "dark" ||
		(chosen !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
	document.documentElement.classList.toggle("dark", isDark);
})();
