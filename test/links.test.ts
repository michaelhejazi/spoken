import { describe, expect, it } from "vitest";
import { LINKS_NOTE_HEADER, Phrase, linkText, linksPath, parseLinksNote, readLinksNote, withNoteAliases } from "../src/links";
import type { NoteStore } from "../src/termsnote";

const p = (target: string, ...aliases: string[]): Phrase => ({ target, aliases });

describe("the link phrases note", () => {
	it("is Link phrases.md in the terms note's folder unless the setting says otherwise", () => {
		expect(linksPath("", "Dictation terms.md")).toBe("Link phrases.md");
		expect(linksPath("  ", "Lists/Spoken/Dictation terms.md")).toBe("Lists/Spoken/Link phrases.md");
		expect(linksPath("/Graph/nodes", "Lists/Dictation terms.md")).toBe("Graph/nodes.md");
	});

	it("is read with the terms note's rules: frontmatter, headings, comments, blank lines and list markers", () => {
		const note = [
			"---",
			"tags: [spoken]",
			"---",
			"%% a comment %%",
			"# People and places",
			"",
			"- Ridge loop",
			"1. Bramblewick %% inline comment %%",
			"- [ ] Seed list",
			"%% across",
			"Not a phrase",
			"lines %%",
		].join("\n");
		expect(parseLinksNote(note)).toEqual([p("Ridge loop"), p("Bramblewick"), p("Seed list")]);
	});

	it("a line is Target, or Target | alias, alias; without a pipe, commas separate targets", () => {
		expect(parseLinksNote("Ridge loop | the loop, ridge trail\nBramblewick, Seed list\nKestrel Tarn|the tarn")).toEqual([
			p("Ridge loop", "the loop", "ridge trail"),
			p("Bramblewick"),
			p("Seed list"),
			p("Kestrel Tarn", "the tarn"),
		]);
	});

	it("a target named twice is one target with both lines' aliases; a name no link can carry is skipped", () => {
		expect(parseLinksNote("Ridge loop | the loop\nridge loop | ridge trail\nC# notes\n | orphan alias")).toEqual([p("Ridge loop", "the loop", "ridge trail")]);
	});

	it("the note Spoken creates is two comment lines, so it holds no phrases", () => {
		expect(LINKS_NOTE_HEADER.trimEnd().split("\n")).toHaveLength(2);
		expect(parseLinksNote(LINKS_NOTE_HEADER)).toEqual([]);
	});

	it("a missing or unreadable note means no phrases", async () => {
		const store = (files: Record<string, string>, broken = false): NoteStore => ({
			exists: async (path) => path in files,
			read: async (path) => (broken ? Promise.reject(new Error("locked")) : files[path]),
			create: async () => {},
		});
		expect(await readLinksNote(store({}), "Link phrases.md")).toEqual([]);
		expect(await readLinksNote(store({ "Link phrases.md": "Bramblewick" }, true), "Link phrases.md")).toEqual([]);
		expect(await readLinksNote(store({ "Link phrases.md": "Bramblewick" }), "Link phrases.md")).toEqual([p("Bramblewick")]);
	});

	it("a target's aliases include its note's own aliases frontmatter", () => {
		const aliases: Record<string, string[]> = { Bramblewick: ["BW", "the village"] };
		expect(withNoteAliases([p("Bramblewick", "bramble"), p("Ridge loop")], (t) => aliases[t] ?? [])).toEqual([
			p("Bramblewick", "bramble", "BW", "the village"),
			p("Ridge loop"),
		]);
	});
});

describe("linkText: deterministic and conservative", () => {
	it("an exact match stays bare: [[Target]]", () => {
		expect(linkText("Walked the Ridge loop today.", [p("Ridge loop")])).toBe("Walked the [[Ridge loop]] today.");
	});

	it("matching ignores case, but the words keep theirs: [[Target|words as said]] when only case differs", () => {
		expect(linkText("Walked the RIDGE LOOP today.", [p("Ridge loop")])).toBe("Walked the [[Ridge loop|RIDGE LOOP]] today.");
		expect(linkText("Tended the autumn garden.", [p("Autumn garden")])).toBe("Tended the [[Autumn garden|autumn garden]].");
	});

	it("an alias said: [[Target|words as said]]", () => {
		expect(linkText("Walked The Loop today.", [p("Ridge loop", "the loop")])).toBe("Walked [[Ridge loop|The Loop]] today.");
	});

	it("whole words only", () => {
		expect(linkText("Ridged, unridge, ridgeline, ridge_x, ridge2.", [p("Ridge")])).toBe("Ridged, unridge, ridgeline, ridge_x, ridge2.");
		expect(linkText("A ridge, then (ridge).", [p("Ridge")])).toBe("A [[Ridge|ridge]], then (ridge).");
	});

	it("a possessive 's or plural s is tolerated and kept outside the brackets", () => {
		expect(linkText("Bramblewick's bakery.", [p("Bramblewick")])).toBe("[[Bramblewick]]'s bakery.");
		expect(linkText("Bramblewick’s bakery.", [p("Bramblewick")])).toBe("[[Bramblewick]]’s bakery.");
		expect(linkText("Two ridges.", [p("Ridge")])).toBe("Two [[Ridge|ridge]]s.");
		expect(linkText("The loop's end.", [p("Ridge loop", "the loop")])).toBe("[[Ridge loop|The loop]]'s end.");
	});

	it("longest match first: a longer target wins over a shorter one inside it", () => {
		expect(linkText("The ridge loop.", [p("Ridge"), p("Ridge loop")])).toBe("The [[Ridge loop|ridge loop]].");
	});

	it("one target's alias never links inside a longer target that matched, even where that one isn't linked again", () => {
		const phrases = [p("Kestrel Tarn"), p("Kestrel", "the ridge")];
		expect(linkText("Kestrel Tarn froze. Kestrel Tarn again. Then Kestrel.", phrases)).toBe(
			"[[Kestrel Tarn]] froze. Kestrel Tarn again. Then [[Kestrel]].",
		);
	});

	it("only the first mention of each target per take, whichever form comes first", () => {
		expect(linkText("The loop, then the ridge loop, then the loop.", [p("Ridge loop", "the loop")])).toBe(
			"[[Ridge loop|The loop]], then the ridge loop, then the loop.",
		);
	});

	it("nothing inside existing [[links]] or embeds is touched", () => {
		expect(linkText("See [[Ridge loop notes]] and ![[ridge loop.png]], then ridge loop.", [p("Ridge loop")])).toBe(
			"See [[Ridge loop notes]] and ![[ridge loop.png]], then [[Ridge loop|ridge loop]].",
		);
	});

	it("nothing inside backticks, inline or fenced", () => {
		expect(linkText("Run `bramblewick map` then ```\nbramblewick\n``` then Bramblewick.", [p("Bramblewick")])).toBe(
			"Run `bramblewick map` then ```\nbramblewick\n``` then [[Bramblewick]].",
		);
	});

	it("nothing inside a URL or a Markdown link", () => {
		expect(linkText("Go to https://bramblewick.example/bramblewick or www.bramblewick.example, [bramblewick](x) then Bramblewick.", [p("Bramblewick")])).toBe(
			"Go to https://bramblewick.example/bramblewick or www.bramblewick.example, [bramblewick](x) then [[Bramblewick]].",
		);
	});

	it("a common word listed on purpose as an alias links once, and only as a whole word", () => {
		// "bed" is an alias of Garden bed: Bedded is another word, and every later bed, beds or garden bed stays as said.
		const text = "Bedded down the bed today; the bed needs mulch. Two beds, and the garden bed is done.";
		expect(linkText(text, [p("Garden bed", "bed")])).toBe(
			"Bedded down the [[Garden bed|bed]] today; the bed needs mulch. Two beds, and the garden bed is done.",
		);
	});

	it("words across a line break are not one phrase, and spacing within one is kept", () => {
		expect(linkText("ridge\nloop", [p("Ridge loop")])).toBe("ridge\nloop");
		expect(linkText("ridge  loop", [p("Ridge loop")])).toBe("[[Ridge loop|ridge  loop]]");
	});

	it("two targets claiming one alias: the first listed keeps it", () => {
		expect(linkText("Walk to the creek.", [p("Alder Creek", "the creek"), p("Moss Creek", "the creek")])).toBe(
			"Walk to [[Alder Creek|the creek]].",
		);
	});

	it("no phrases, no change; letters beyond ASCII are letters", () => {
		expect(linkText("Ridge loop.", [])).toBe("Ridge loop.");
		expect(linkText("Café Noir and Cafés and écafé.", [p("Café")])).toBe("[[Café]] Noir and Cafés and écafé.");
	});
});
