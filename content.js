"use strict";

(() => {
	if (window.__hidePrices) return;
	window.__hidePrices = true;

	// ---------- Price detection ----------

	const CODES = "EUR|USD|GBP|CHF|JPY|CNY|SEK|NOK|DKK|PLN|CZK|HUF|RON|CAD|AUD|NZD|BRL|INR|RUB|TRY|MXN";
	const SYM = String.raw`(?:(?:US|AU?|C|R|HK|NZ|S)?\$|[€£¥₹₽₺₩₪฿₫₱₴₦]|zł|Kč|kr\.?(?![\p{L}])|(?<![\p{L}])(?:${CODES}|[Ee]ur(?:o|os)?)(?![\p{L}]))`;
	const NUM = String.raw`(?<![\d.,])(?:\d{1,3}(?:[.,'’\u00a0\u202f\u2009 ]\d{3})+|\d+)(?:[.,]\d{1,2}|[.,][-–])?(?!\d)`;
	const PRICE_SRC = String.raw`${SYM}\s?(?:${NUM})|(?:${NUM})\s?${SYM}`;
	const PRICE = new RegExp(PRICE_SRC, "u");
	const PRICE_G = new RegExp(PRICE_SRC, "gu");
	const DIGIT = /\d/;
	// A piece of a split price: digits and separators only (e.g. "12", ",99", "1.299").
	const FRAGMENT = /^[\s\d.,'’\-–]+$/;
	const FILLER = /[\s\-–—:;\/|()*+~.,!]/g;

	// Elements whose name says "price" (even without a currency symbol).
	const PRICE_SEL = [
		'[itemprop="price"]', '[itemprop="lowPrice"]', '[itemprop="highPrice"]', "[data-price]",
		'[class*="price" i]', '[class*="prezzo" i]', '[class*="prix" i]', '[class*="preis" i]', '[class*="precio" i]',
	].join(",");
	const INTERACTIVE = "button,input,select,textarea";
	const SKIP = new Set(["script", "style", "noscript", "textarea", "input", "select", "option", "code", "pre",
		"kbd", "samp", "svg", "math", "template", "iframe", "canvas", "video", "audio", "head", "title"]);
	const MARK = "data-np-price";
	const TITLE_KEY = "data-np-title"; // original tooltip, restored when switched off
	const SVG_NS = "http://www.w3.org/2000/svg";
	const MASK = "•••";

	const norm = (s) => s.replace(/\s+/g, " ").trim();
	// What is left after removing prices and punctuation.
	const leftover = (s) => s.replace(PRICE_G, "").replace(FILLER, "").length;

	function blocked(el) {
		for (let e = el; e; e = e.parentElement) {
			if (SKIP.has(e.localName) || e.hasAttribute(MARK)) return true;
		}
		return el?.isContentEditable ?? true;
	}

	const hasInteractive = (el) => el.matches(INTERACTIVE) || el.querySelector(INTERACTIVE) !== null;

	// ---------- State: attributes (robust) + Highlight (grey bar) ----------

	let hl = null;
	try {
		hl = new Highlight();
	} catch (err) {
		console.warn("[Hide Prices] Highlight API unavailable, no grey bar:", err);
	}
	const elRanges = new Map(); // Element -> Range (grey bar only)
	const splits = new Map();   // original Text -> nodes we inserted right after it

	function markElement(el) {
		if (el === document.body || el === document.documentElement) return;
		el.setAttribute(MARK, "");
		scanTitles(el);
		if (!hl) return;
		const r = document.createRange();
		r.selectNodeContents(el);
		hl.add(r);
		elRanges.set(el, r);
	}

	function refreshElement(el) {
		const r = elRanges.get(el);
		if (r) r.selectNodeContents(el);
	}

	// Price inside a sentence: wrap just the price in <np-price>. The original node stays
	// in place (holding the text before the price), so frameworks that keep a reference
	// to it keep working; the pieces inserted after it are recorded in `splits` and
	// removed if the page rewrites or removes the node.
	function splitPrices(t) {
		const matches = [...t.data.matchAll(PRICE_G)];
		if (!matches.length) return;
		const added = [];
		for (let i = matches.length - 1; i >= 0; i--) {
			const m = matches[i];
			const price = t.splitText(m.index);
			const rest = price.splitText(m[0].length);
			const w = document.createElement("np-price");
			price.replaceWith(w);
			w.append(price);
			markElement(w);
			if (rest.data) added.unshift(w, rest);
			else {
				rest.remove();
				added.unshift(w);
			}
		}
		splits.set(t, { prefix: t.data, added });
	}

	// The page removed or rewrote the original node, or touched our pieces.
	function isStale(t) {
		const s = splits.get(t);
		return !t.isConnected || t.data !== s.prefix || !s.added.every((n) => n.isConnected);
	}

	// Undo splitPrices.
	function unsplit(t) {
		const s = splits.get(t);
		if (!s) return;
		splits.delete(t);
		for (const n of s.added) {
			if (n.nodeType === Node.ELEMENT_NODE) {
				const r = elRanges.get(n);
				if (r) hl.delete(r);
				elRanges.delete(n);
			}
			n.remove();
		}
	}

	// ---------- Tooltips (title attribute, SVG <title>) and tab title ----------

	const isSvgTitle = (el) => el.localName === "title" && el.namespaceURI === SVG_NS;
	const readTitle = (el) => (isSvgTitle(el) ? el.textContent : el.getAttribute("title"));

	function writeTitle(el, value) {
		if (isSvgTitle(el)) el.textContent = value;
		else el.setAttribute("title", value);
	}

	// Inside a price element any number is masked; elsewhere only the prices.
	function maskedTitle(el, s) {
		return el.closest(`[${MARK}]`) && DIGIT.test(s) ? MASK : s.replace(PRICE_G, MASK);
	}

	function maskTitle(el) {
		const current = readTitle(el);
		if (current === null) return;
		const orig = el.getAttribute(TITLE_KEY);
		if (orig !== null && current === maskedTitle(el, orig)) return; // already masked
		const masked = maskedTitle(el, current);
		if (masked === current) {
			el.removeAttribute(TITLE_KEY); // the page replaced it with something price-free
			return;
		}
		el.setAttribute(TITLE_KEY, current);
		writeTitle(el, masked);
	}

	function scanTitles(root) {
		if (root.nodeType !== Node.ELEMENT_NODE) return;
		const sel = "[title], svg title";
		const list = [...root.querySelectorAll(sel)];
		if (root.matches(sel)) list.unshift(root);
		for (const el of list) maskTitle(el);
	}

	function restoreTitles() {
		for (const el of document.querySelectorAll(`[${TITLE_KEY}]`)) {
			writeTitle(el, el.getAttribute(TITLE_KEY));
			el.removeAttribute(TITLE_KEY);
		}
	}

	let docTitle = null; // { orig, masked }

	function maskDocTitle() {
		const current = document.title;
		if (docTitle && current === docTitle.masked) return;
		const masked = current.replace(PRICE_G, MASK);
		docTitle = masked === current ? null : { orig: current, masked };
		if (docTitle) document.title = masked;
	}

	function restoreDocTitle() {
		if (docTitle && document.title === docTitle.masked) document.title = docTitle.orig;
		docTitle = null;
	}

	// ---------- Scanning ----------

	function processText(t) {
		const data = t.data;
		if (data.length > 5000 || !DIGIT.test(data) || splits.has(t)) return;
		const p = t.parentElement;
		if (!p || p.closest(`[${MARK}]`)) return;

		if (PRICE.test(data)) {
			// Price-only node inside a price-only element: mark the element.
			if (leftover(data) <= 4 && leftover(norm(p.textContent)) <= 4 && !hasInteractive(p)) markElement(p);
			else splitPrices(t);
			return;
		}

		// Price split across elements (e.g. <span>€</span><span>12</span><span>,99</span>).
		// Only numeric pieces start the search, so e.g. a "-25%" badge never hides its row.
		if (data.trim().length > 20 || !FRAGMENT.test(data)) return;
		let el = p;
		for (let i = 0; i < 4 && el && el !== document.body; i++, el = el.parentElement) {
			const txt = norm(el.textContent);
			if (txt.length > 40) break;
			if (PRICE.test(txt) && leftover(txt) <= 12 && !hasInteractive(el)) {
				markElement(el);
				break;
			}
		}
	}

	function scanSelectors(root) {
		const list = [...root.querySelectorAll(PRICE_SEL)];
		if (root.matches(PRICE_SEL)) list.unshift(root);
		for (const el of list) {
			if (el.closest(`[${MARK}]`) || blocked(el)) continue;
			const txt = norm(el.textContent);
			if (txt && txt.length <= 30 && DIGIT.test(txt) && !txt.includes("%") && !hasInteractive(el)) {
				markElement(el);
			}
		}
	}

	const walkFilter = {
		acceptNode(n) {
			if (n.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
			if (SKIP.has(n.localName) || n.hasAttribute(MARK) || n.isContentEditable) return NodeFilter.FILTER_REJECT;
			return NodeFilter.FILTER_SKIP;
		},
	};

	function scan(root) {
		if (!root.isConnected) return;
		if (root.nodeType === Node.TEXT_NODE) {
			if (!blocked(root.parentElement)) processText(root);
			return;
		}
		if (root.nodeType !== Node.ELEMENT_NODE) return;
		if (!blocked(root)) {
			scanSelectors(root);
			const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, walkFilter);
			const texts = [];
			for (let n = w.nextNode(); n; n = w.nextNode()) texts.push(n);
			for (const t of texts) processText(t);
		}
		// Tooltips are checked everywhere, including inside SVG and price elements.
		scanTitles(root);
	}

	function cleanup() {
		for (const t of [...splits.keys()]) {
			if (isStale(t)) unsplit(t);
		}
		if (!hl) return;
		for (const [el, r] of elRanges) {
			if (!el.isConnected) {
				hl.delete(r);
				elRanges.delete(el);
			}
		}
	}

	// ---------- Watching page changes ----------

	let enabled = false;
	let queue = new Set();
	let titleQueue = new Set();
	let needCleanup = false;
	let frame = 0;

	function flush() {
		frame = 0;
		const batch = queue;
		const titles = titleQueue;
		queue = new Set();
		titleQueue = new Set();
		if (needCleanup) cleanup();
		needCleanup = false;
		for (const n of batch) {
			// Text rewritten by the page: drop our pieces, then analyse it from scratch.
			if (n.nodeType === Node.TEXT_NODE) unsplit(n);
			scan(n);
		}
		for (const el of titles) {
			if (el.isConnected) maskTitle(el);
		}
		maskDocTitle();
		observer.takeRecords(); // discard the mutations we caused
	}

	function schedule() {
		if (!frame) frame = requestAnimationFrame(flush);
	}

	const observer = new MutationObserver((muts) => {
		for (const m of muts) {
			if (m.type === "attributes") {
				if (m.attributeName === "title") titleQueue.add(m.target);
				// The page rewrote <html>'s attributes: put ours back.
				else if (enabled && !document.documentElement.hasAttribute("data-np-hide")) {
					document.documentElement.setAttribute("data-np-hide", "");
				}
				continue;
			}
			const target = m.target.nodeType === Node.ELEMENT_NODE ? m.target : m.target.parentElement;
			const svgTitle = target?.closest("svg title");
			if (svgTitle) titleQueue.add(svgTitle);
			const host = target?.closest(`[${MARK}]`);
			if (host) {
				refreshElement(host);
				for (const n of m.addedNodes) queue.add(n); // only for their tooltips
				continue;
			}
			if (m.type === "characterData") {
				queue.add(m.target);
			} else {
				for (const n of m.addedNodes) queue.add(n);
				if (m.removedNodes.length) needCleanup = true;
			}
		}
		schedule();
	});

	function setEnabled(on) {
		const root = document.documentElement;
		if (!root || on === enabled) return;
		enabled = on;
		if (on) {
			root.setAttribute("data-np-hide", "");
			// While switched off the page may have rewritten split text: undo stale splits
			// before rescanning, so that text is analysed again.
			for (const t of [...splits.keys()]) {
				if (isStale(t)) unsplit(t);
			}
			if (hl) {
				// Ranges may have gone stale while switched off: rebuild them.
				hl.clear();
				elRanges.clear();
				for (const el of document.querySelectorAll(`[${MARK}]`)) markElement(el);
				CSS.highlights.set("np-price", hl);
			}
			scan(root);
			maskDocTitle();
			// Only data-np-hide and title are watched: our data-np-price never triggers the observer.
			observer.observe(root, {
				childList: true, subtree: true, characterData: true,
				attributes: true, attributeFilter: ["data-np-hide", "title"],
			});
		} else {
			observer.disconnect();
			if (frame) cancelAnimationFrame(frame);
			frame = 0;
			queue.clear();
			titleQueue.clear();
			root.removeAttribute("data-np-hide");
			if (hl) CSS.highlights.delete("np-price");
			restoreTitles();
			restoreDocTitle();
		}
	}

	browser.runtime.onMessage.addListener((msg) => {
		if (msg?.type === "np-set") setEnabled(msg.on);
	});

	browser.runtime.sendMessage({ type: "np-get", top: window === window.top ? location.href : null })
		.then((res) => setEnabled(Boolean(res?.on)))
		.catch((err) => console.warn("[Hide Prices] could not read state:", err));
})();
