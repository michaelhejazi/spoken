import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Phase, SessionDeps } from "../src/session";

// The sheet over a stand-in for Obsidian's Modal and its DOM helpers
// (createDiv, createSpan, createEl, addClass, setText, empty). How it looks is
// design/playground's to show; this holds each state to its one header line,
// its hero and its footer of one primary and the rest as text.
interface El {
	tag: string;
	cls: string[];
	text: string;
	attr: Record<string, string>;
	tooltip?: string;
	children: El[];
	click(): void;
}
type Opts = { cls?: string | string[]; text?: string; attr?: Record<string, string> };
function el(tag: string, o: Opts = {}): El & Record<string, unknown> {
	const handlers: Array<() => void> = [];
	const e = {
		tag,
		cls: o.cls === undefined ? [] : Array.isArray(o.cls) ? [...o.cls] : [o.cls],
		text: o.text ?? "",
		attr: { ...o.attr },
		tooltip: undefined as string | undefined,
		children: [] as El[],
		createEl(t: string, oo?: Opts) {
			const c = el(t, oo);
			e.children.push(c);
			return c;
		},
		createDiv(oo?: Opts) {
			return e.createEl("div", oo);
		},
		createSpan(oo?: Opts) {
			return e.createEl("span", oo);
		},
		addClass(c: string) {
			e.cls.push(c);
		},
		removeClass(c: string) {
			e.cls = e.cls.filter((x) => x !== c);
		},
		toggleClass(c: string, on: boolean) {
			e.cls = e.cls.filter((x) => x !== c);
			if (on) e.cls.push(c);
		},
		setCssProps() {},
		setText(t: string) {
			e.text = t;
		},
		empty() {
			e.children.length = 0;
		},
		contains(other: El): boolean {
			return other === (e as El) || e.children.some((c) => (c as El & { contains(o: El): boolean }).contains(other));
		},
		addEventListener(_: string, fn: () => void) {
			handlers.push(fn);
		},
		click() {
			for (const fn of handlers) fn();
		},
		getContext: () => null,
	};
	return e;
}
function add(parent: El, child: El): El {
	parent.children.push(child);
	return child;
}
vi.mock("obsidian", () => {
	class Modal {
		modalEl = el("div", { cls: "modal" });
		titleEl = add(this.modalEl, el("div", { cls: "modal-title" }));
		contentEl = add(this.modalEl, el("div", { cls: "modal-content" }));
		constructor(public app: unknown) {
			// Obsidian's close button, first in the modal as in the app.
			this.modalEl.children.unshift(el("div", { cls: "modal-close-button" }));
		}
		close() {}
	}
	class Stub {}
	// Obsidian's icon and tooltip helpers: recorded on the stand-in element for tests.
	const setIcon = (parent: El, name: string) => void parent.children.push(el("svg", { cls: `lucide-${name}` }));
	const setTooltip = (target: El, tooltip: string) => {
		target.tooltip = tooltip;
	};
	return { Modal, MarkdownView: Stub, Notice: Stub, TFile: Stub, setIcon, setTooltip };
});

const { DictateModal, SIMPLER_TRANSCRIPTION, selectedStyle } = await import("../src/modal");

const NAME = "A very long note name that ends in an ellipsis";
const ready = (extra: Partial<Extract<Phase, { kind: "ready" }>> = {}, text = "Tell Vexo hello."): Phase => ({
	kind: "ready",
	text,
	plain: text,
	biased: true,
	durationMs: 42_000,
	targetGone: false,
	style: "clean",
	...extra,
});

/** Each state: its pill word, its primary button (or none) and its text buttons. */
const STATES: Array<[string, Phase, string, string | null, string[]]> = [
	["unsupported", { kind: "unsupported", message: "No microphone." }, "Can't record", "Close", []],
	["starting", { kind: "starting" }, "Starting", null, ["Cancel"]],
	["recording", { kind: "recording", elapsedMs: 12_000, warning: false }, "Recording", "Stop", ["Cancel"]],
	["recording (warning)", { kind: "recording", elapsedMs: 95_000, warning: true }, "Recording", "Stop", ["Cancel"]],
	["cleaning", { kind: "cleaning", durationMs: 12_000, terms: 3, style: "clean" }, "Cleaning", null, ["Cancel"]],
	["ready", ready(), "Ready", "Insert", ["Discard", "Retake"]],
	["ready (note gone)", ready({ targetGone: true }), "Ready", "Copy", ["Discard"]],
	["failed", { kind: "failed", message: "No signal.", durationMs: 12_000, takeKept: true }, "Not cleaned", "Try again", ["Discard"]],
];

interface Drawn {
	sheet: El;
	modal: El;
	calls: string[];
}
function draw(p: Phase): Drawn {
	const target = { editor: {}, ctx: {}, file: { basename: NAME } };
	const modal = new DictateModal({} as never, target as never, { capMs: 120_000 } as SessionDeps, 3, () => {});
	const inside = modal as unknown as { render(p: Phase): void; hideChrome(): void; session: Record<string, unknown>; contentEl: El; modalEl: El };
	const calls: string[] = [];
	for (const name of ["stop", "retry", "retake", "restyle", "setLinks"]) {
		inside.session[name] = (arg?: string | boolean) => void calls.push(arg !== undefined ? `${name}(${arg})` : name);
	}
	inside.hideChrome();
	inside.render(p);
	return { sheet: inside.contentEl, modal: inside.modalEl, calls };
}

/** Every text under an element, in order. */
const texts = (e: El): string[] => [e.text, ...e.children.flatMap(texts)].filter(Boolean);
const find = (e: El, cls: string): El | undefined => (e.cls.includes(cls) ? e : e.children.map((c) => find(c, cls)).find(Boolean));
const all = (e: El, cls: string): El[] => [...(e.cls.includes(cls) ? [e] : []), ...e.children.flatMap((c) => all(c, cls))];

describe("the sheet, every state", () => {
	// The recording sheet starts its wave; under Node no frame ever comes.
	const w = window as unknown as Record<string, unknown>;
	const saved = { raf: w.requestAnimationFrame, caf: w.cancelAnimationFrame };
	beforeAll(() => {
		w.requestAnimationFrame = () => 1;
		w.cancelAnimationFrame = () => {};
	});
	afterAll(() => {
		w.requestAnimationFrame = saved.raf;
		w.cancelAnimationFrame = saved.caf;
	});

	it.each(STATES)("%s: a handle, one header line, the hero, then the footer", (_, p) => {
		const { sheet } = draw(p);
		expect(sheet.children.map((c) => c.cls[0])).toEqual(["spoken-handle", "spoken-head", "spoken-body", "spoken-foot"]);
		expect(find(sheet, "spoken-body")!.cls).toContain("is-entering");
	});

	it.each(STATES)("%s: the pill says one word and the note's name is the right-hand element", (_, p, word) => {
		const head = draw(p).sheet.children[1];
		expect(head.children.map((c) => c.cls[0])).toEqual(["spoken-pill", "spoken-into"]);
		expect(texts(head.children[0])).toEqual([word]);
		expect(head.children[1].text).toBe(NAME);
		expect(head.children[1].cls).not.toContain("spoken-beside-close");
	});

	it.each(STATES)("%s: one primary at most, the rest as text buttons", (_, p, __, primary, quiet) => {
		const foot = draw(p).sheet.children[3];
		const primaries = all(foot, "spoken-primary");
		expect(primaries.map((b) => b.text)).toEqual(primary ? [primary] : []);
		if (primary) expect(primaries[0].cls).toContain("mod-cta");
		else expect(find(foot, "spoken-progress")).toBeDefined();
		expect(all(foot, "spoken-quiet").map((b) => b.text)).toEqual(quiet);
	});

	it.each(STATES)("%s: the sheet grows to its content only in Ready, Failed and Unsupported", (_, p) => {
		const grown = ["unsupported", "ready", "failed"].includes(p.kind);
		expect(draw(p).sheet.cls.includes("is-grown")).toBe(grown);
	});

	it("Obsidian's close button and title are hidden in this modal, and the content is not", () => {
		const { modal } = draw({ kind: "starting" });
		const [close, title, content] = modal.children;
		expect(close.cls).toEqual(["modal-close-button", "spoken-chrome"]);
		expect(title.cls).toEqual(["modal-title", "spoken-chrome"]);
		expect(content.cls).not.toContain("spoken-chrome");
	});

	it("Recording and Cleaning share one stage: the timer, the wave, one caption", () => {
		for (const p of STATES.slice(2, 5).map((s) => s[1])) {
			const stage = find(draw(p).sheet, "spoken-stage")!;
			expect(stage.children.map((c) => c.cls[0])).toEqual(["spoken-clock", "spoken-wave", "spoken-caption"]);
		}
		const recording = find(draw(STATES[2][1]).sheet, "spoken-stage")!;
		expect(texts(recording.children[0])).toEqual(["0:12", " / 2:00"]);
		expect(recording.children[1].cls).not.toContain("is-frozen");
		expect(recording.children[2].text).toBe("Names and terms: 3");
		const cleaning = find(draw(STATES[4][1]).sheet, "spoken-stage")!;
		expect(cleaning.children[1].cls).toContain("is-frozen");
		expect(cleaning.children[2].text).toBe("Clean · 3 terms");
		const sending = find(draw({ kind: "cleaning", durationMs: 12_000, terms: null, style: "rewrite" }).sheet, "spoken-stage")!;
		expect(sending.children[2].text).toBe("Sending the take");
	});

	it("thirty seconds left: the pill, the timer and the caption turn amber, and the caption counts down", () => {
		const { sheet } = draw(STATES[3][1]);
		expect(find(sheet, "spoken-pill")!.cls).toContain("is-amber");
		expect(find(sheet, "spoken-clock")!.cls).toContain("is-amber");
		expect(find(sheet, "spoken-caption")!.text).toBe("25 seconds left");
	});

	it("the buttons reach the session", () => {
		const press = (p: Phase, text: string) => {
			const d = draw(p);
			const b = [...all(d.sheet, "spoken-primary"), ...all(d.sheet, "spoken-quiet")].find((x) => x.text === text)!;
			b.click();
			return d.calls;
		};
		expect(press(STATES[2][1], "Stop")).toEqual(["stop"]);
		expect(press(ready(), "Retake")).toEqual(["retake"]);
		expect(press(STATES[7][1], "Try again")).toEqual(["retry"]);
	});
});

describe("the progress line, in the primary's place while waiting", () => {
	const line = (p: Phase) => {
		const progress = find(draw(p).sheet, "spoken-progress")!;
		return progress.children.map((s) => `${texts(s).join("")}:${s.cls.find((c) => c.startsWith("is-"))}`);
	};

	it("starting: one segment, Transcribe to come", () => {
		expect(line({ kind: "starting" })).toEqual(["Transcribe:is-todo"]);
	});

	it("cleaning: one segment, Transcribe running and current for screen readers", () => {
		const p: Phase = { kind: "cleaning", durationMs: 12_000, terms: 3, style: "clean" };
		expect(line(p)).toEqual(["Transcribe:is-running"]);
		const progress = find(draw(p).sheet, "spoken-progress")!;
		expect(progress.children.map((s) => s.attr["aria-current"])).toEqual(["step"]);
	});
});

describe("Style on the Ready sheet", () => {
	const seg = (s: El) => all(s, "spoken-seg-item").map((b) => `${b.text}${b.cls.includes("is-active") ? "*" : ""}`);

	it("after Clean: the meta line says words and time, and As I said it · Clean · Rewrite has Clean lit", () => {
		const { sheet } = draw(ready());
		expect(find(sheet, "spoken-facts")!.text).toBe("3 words · 0:42");
		expect(find(sheet, "spoken-seg")!.attr["aria-label"]).toBe("Style");
		expect(seg(sheet)).toEqual(["As I said it", "Clean*", "Rewrite"]);
		expect(find(sheet, "spoken-note")).toBeUndefined();
	});

	it("with As I said it or Rewrite: that segment is lit", () => {
		expect(seg(draw(ready({ style: "said" })).sheet)).toEqual(["As I said it*", "Clean", "Rewrite"]);
		expect(seg(draw(ready({ style: "rewrite" })).sheet)).toEqual(["As I said it", "Clean", "Rewrite*"]);
	});

	it("after a verbatim fallback: nothing is lit and one quiet line has the reason as its tooltip", () => {
		const d = draw(ready({ style: "clean", fallback: "Gemini took too long." }, "tell vekso hello"));
		expect(seg(d.sheet)).toEqual(["As I said it", "Clean", "Rewrite"]);
		const note = find(d.sheet, "spoken-note")!;
		expect(note.text).toBe(SIMPLER_TRANSCRIPTION);
		expect(note.text).toBe("Used a simpler transcription.");
		expect(note.tooltip).toBe("Gemini took too long.");
		expect(note.cls).not.toContain("is-error");
		// Every style button (including the original Clean) can be tapped to retry one-pass.
		all(d.sheet, "spoken-seg-item")[1].click();
		expect(d.calls).toEqual(["restyle(clean)"]);
	});

	it("a segment re-sends this take in its style; the lit one does nothing", () => {
		const d = draw(ready({ style: "clean" }));
		const [said, clean, rewrite] = all(d.sheet, "spoken-seg-item");
		clean.click();
		said.click();
		rewrite.click();
		expect(d.calls).toEqual(["restyle(said)", "restyle(rewrite)"]);
		expect(clean.attr["aria-pressed"]).toBe("true");
		expect(said.attr["aria-pressed"]).toBe("false");
	});

	it("with the note gone: no styles to choose, the reason in the error colour", () => {
		const { sheet } = draw(ready({ targetGone: true }));
		expect(find(sheet, "spoken-seg")).toBeUndefined();
		expect(find(sheet, "spoken-note")!.cls).toContain("is-error");
	});

	it("selectedStyle: the style that ran, none when Spoken fell back", () => {
		expect(selectedStyle({ style: "rewrite" })).toBe("rewrite");
		expect(selectedStyle({ style: "rewrite", fallback: "Gemini took too long." })).toBeNull();
	});
});

describe("Links on the Ready sheet", () => {
	const linked = (on: boolean, extra: Partial<Extract<Phase, { kind: "ready" }>> = {}) =>
		ready({ plain: "Tell Vexo hello.", style: "clean", links: on, ...extra }, on ? "Tell [[Vexo|the Vexo team]] hello." : "Tell Vexo hello.");

	it("with Links off in settings there is no toggle", () => {
		expect(find(draw(ready()).sheet, "spoken-link")).toBeUndefined();
	});

	it("lit: one link glyph at the right end of the meta line, after the styles", () => {
		const { sheet } = draw(linked(true));
		const end = find(find(sheet, "spoken-meta")!, "spoken-meta-end")!;
		expect(end.children.map((c) => c.cls[0])).toEqual(["spoken-seg", "spoken-link"]);
		const toggle = end.children[1];
		expect(toggle.cls).toContain("is-active");
		expect(toggle.attr["aria-pressed"]).toBe("true");
		expect(toggle.children.map((c) => c.cls[0])).toEqual(["lucide-link"]);
	});

	it("unlit when this take's links are off; a tap asks for the other way", () => {
		const off = draw(linked(false));
		const toggle = find(off.sheet, "spoken-link")!;
		expect(toggle.cls).not.toContain("is-active");
		expect(toggle.attr["aria-pressed"]).toBe("false");
		toggle.click();
		const on = draw(linked(true));
		find(on.sheet, "spoken-link")!.click();
		expect([...off.calls, ...on.calls]).toEqual(["setLinks(true)", "setLinks(false)"]);
	});

	it("the words show the brackets as they will insert, and the count ignores them", () => {
		const { sheet } = draw(linked(true));
		expect(find(sheet, "spoken-text")!.text).toBe("Tell [[Vexo|the Vexo team]] hello.");
		expect(find(sheet, "spoken-facts")!.text).toBe("3 words · 0:42");
	});

	it("with the note gone: no toggle, as no styles", () => {
		expect(find(draw(linked(true, { targetGone: true })).sheet, "spoken-link")).toBeUndefined();
	});
});

describe("styles.css and the playground", () => {
	const css = readFileSync("styles.css", "utf8");

	it("hides what src/modal.ts marks without naming Obsidian's close button", () => {
		expect(css).toMatch(/\.modal\.spoken-modal > \.spoken-chrome \{\s*display: none;\s*\}/);
		expect(css).not.toMatch(/modal-close-button|modal-header-button|spoken-beside-close/);
	});

	it("the sheet's corners are --radius-l throughout (dots and spinners stay round)", () => {
		const sheet = css.slice(0, css.indexOf("/* Settings:"));
		expect(sheet).toMatch(/var\(--radius-l\)/);
		expect(sheet).not.toMatch(/--radius-[sm]\b|border-radius: \d+px/);
	});

	it("state changes fade in over 150 ms, and a change of height takes the same 150 ms", () => {
		expect(css).toMatch(/\.spoken-body\.is-entering \{\s*animation: spoken-in 150ms/);
		expect(css).toMatch(/\.is-sizing \{[^}]*transition: height 150ms/);
	});

	it("heights: compact min(380px, 72vh); grown up to 70vh in a dialog and 85vh on a phone", () => {
		expect(css).toContain("--spoken-compact: min(380px, calc(72 * var(--spoken-vh, 1vh)));");
		expect(css).toMatch(/\.spoken\.is-grown \{[^}]*min-height: var\(--spoken-compact\);\s*max-height: calc\(70 \* var\(--spoken-vh, 1vh\)\);/);
		expect(css).toMatch(/\.is-phone [^{]*\.is-grown \{\s*max-height: calc\(85 \* var\(--spoken-vh, 1vh\)\);/);
	});

	it("the progress line stands at the primary's height, and the words fade only while there is more", () => {
		expect(css).toMatch(/\.spoken-progress \{\s*height: 48px;/);
		expect(css).toMatch(/button\.spoken-primary \{[^}]*height: 48px;/);
		expect(css).toMatch(/\.spoken-text\.is-more \{[^}]*calc\(100% - var\(--size-4-8\)\)/);
		expect(css.slice(css.indexOf(".spoken-text {"), css.indexOf(".spoken-text.is-more"))).not.toContain("mask-image");
	});

	it("the built playground carries today's styles.css and draws every state", () => {
		const page = readFileSync("design/playground/index.html", "utf8");
		expect(page).toContain(css.replace(/<\/style/gi, "<\\/style"));
		for (const name of [
			"Starting",
			"Recording",
			"Recording, 30 s left",
			"Cleaning",
			"Ready, long",
			"Ready, links on",
			"Ready, links off",
			"Ready, short",
			"Ready, simpler",
			"Ready, note gone",
			"Failed",
			"Unsupported",
		]) {
			expect(page).toContain(`"${name}"`);
		}
	});
});
