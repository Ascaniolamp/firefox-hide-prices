"use strict";

// Sites (hostname without "www.") where prices are hidden.
async function getSites() {
	const { sites = [] } = await browser.storage.local.get("sites");
	return new Set(sites);
}

function siteOf(url) {
	if (!url) return null;
	let u;
	try {
		u = new URL(url);
	} catch (err) {
		console.warn("Invalid URL:", url, err);
		return null;
	}
	if (u.protocol === "file:") return "file://";
	if (u.protocol !== "http:" && u.protocol !== "https:") return null;
	return u.hostname.replace(/^www\./, "");
}

async function updateAction(tabId, url, sites) {
	const site = siteOf(url);
	const on = site !== null && (sites ?? (await getSites())).has(site);
	const title = site === null
		? "Hide Prices: not available on this page"
		: `Hide Prices: ${on ? "ON" : "off"} for ${site} (click to toggle)`;
	await Promise.all([
		browser.action.setIcon({ tabId, path: on ? "icons/on.svg" : "icons/off.svg" }),
		browser.action.setTitle({ tabId, title }),
	]);
}

async function toggle(tab) {
	const site = siteOf(tab?.url);
	if (site === null) return;
	const sites = await getSites();
	const on = !sites.has(site);
	if (on) sites.add(site);
	else sites.delete(site);
	await browser.storage.local.set({ sites: [...sites] });

	// Apply immediately to every tab on the same site, without reloading.
	const tabs = await browser.tabs.query({});
	await Promise.all(tabs
		.filter((t) => siteOf(t.url) === site)
		.map(async (t) => {
			await updateAction(t.id, t.url, sites);
			try {
				await browser.tabs.sendMessage(t.id, { type: "np-set", on });
			} catch (err) {
				// Page without the content script (e.g. loaded before the extension was installed).
				console.debug("Tab", t.id, "unreachable:", err.message);
			}
		}));
}

browser.action.onClicked.addListener(toggle);

browser.runtime.onMessage.addListener(async (msg, sender) => {
	if (msg?.type !== "np-get") return undefined;
	// The top frame sends its own URL (sender.tab.url may still be the previous one).
	const url = msg.top ?? sender.tab?.url;
	const sites = await getSites();
	if (msg.top && sender.tab) await updateAction(sender.tab.id, url, sites);
	return { on: sites.has(siteOf(url)) };
});

browser.tabs.onUpdated.addListener((tabId, info, tab) => {
	if (info.url || info.status === "complete") {
		updateAction(tabId, tab.url).catch((err) => console.warn("updateAction:", err));
	}
});
