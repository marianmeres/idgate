// The "Sign out" button: asks idgate to sign the person out, for every app of the site.
//
// The page has to ask by itself. idgate takes this only from a page of the site, and it is the
// browser that drops the cookie. A page that is bundled would call `signOut` of the kit.
const button = document.querySelector("button[data-logout-url]");

button.addEventListener("click", async () => {
	button.disabled = true;
	const isSignedOut = await fetch(button.dataset.logoutUrl, {
		method: "POST",
		credentials: "include",
	}).then(
		(res) => res.status === 200,
		() => false,
	);
	// The page belongs to nobody now, so the server sends the browser to sign in.
	if (isSignedOut) location.reload();
	else button.disabled = false;
});
