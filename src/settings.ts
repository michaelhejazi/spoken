import { App, PluginSettingTab, Setting, SettingDefinitionItem } from "obsidian";
import type { ButtonComponent } from "obsidian";
import { DEFAULT_MODEL, DEFAULT_STYLE, FALLBACK_MODEL, STYLES, Style, isStyle } from "./gemini-request";
import { linksPath } from "./links";
import type SpokenPlugin from "./main";
import { PROVIDERS, Provider, ProviderSettings, visibleProviders } from "./provider";
import type { SignalPath } from "./signals";
import { DEFAULT_TERMS_PATH, termsPath } from "./termsnote";

export interface SpokenSettings extends ProviderSettings {
	/** Longest recording, whole minutes 1–15. */
	maxMinutes: number;
	/** The vault path of the names-and-terms note. */
	termsPath: string;
	/** How the one-pass model shapes what was said (src/gemini-request.ts). */
	style: Style;
	/** Links: the first mention of each phrase in the link phrases note becomes a wiki-link. */
	links: boolean;
	/** The link phrases note's vault path; blank means Link phrases.md beside the terms note. */
	linksPath: string;
	/**
	 * 0.1.x's in-settings list, one per line. Never read for a take: moved into
	 * the terms note once, or kept here until the user chooses (src/termsnote.ts).
	 */
	terms?: string;
}

export const DEFAULT_SETTINGS: SpokenSettings = {
	provider: "gemini",
	geminiKey: "",
	geminiModel: DEFAULT_MODEL,
	maxMinutes: 5,
	termsPath: DEFAULT_TERMS_PATH,
	style: DEFAULT_STYLE,
	links: false,
	linksPath: "",
};

export const MIN_MINUTES = 1;
export const MAX_MINUTES = 15;

export function clampMinutes(n: unknown): number {
	const v = Math.round(Number(n));
	if (!Number.isFinite(v)) return DEFAULT_SETTINGS.maxMinutes;
	return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, v));
}

const LEGACY_POLISH_TO_STYLE: Record<string, Style> = {
	off: "said",
	light: "clean",
	full: "rewrite",
};

function migrateLegacyStyle(value: unknown): Style | null {
	if (typeof value !== "string") return null;
	return Object.prototype.hasOwnProperty.call(LEGACY_POLISH_TO_STYLE, value) ? LEGACY_POLISH_TO_STYLE[value] : null;
}

/**
 * Settings as saved, brought up to date. An unknown provider becomes Gemini;
 * 0.5–0.7 Polish levels migrate (off → said, light → clean, full → rewrite,
 * unknown → clean); an old saved polishModel is ignored and dropped; and a
 * saved geminiModel still holding the old default transcriber moves to the new
 * one-pass default. `changed` says whether the result should be saved back.
 */
export function upgradeSettings(data: unknown): { settings: SpokenSettings; changed: boolean } {
	const raw = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
	const { polish: savedPolish, polishModel: savedPolishModel, ...rest } = raw;
	const saved = rest as Partial<SpokenSettings>;
	const settings: SpokenSettings = { ...DEFAULT_SETTINGS, ...saved };
	let changed = false;

	if (saved.provider !== undefined && !(visibleProviders() as string[]).includes(saved.provider)) {
		settings.provider = "gemini";
		changed = true;
	}
	if (savedPolishModel !== undefined) {
		changed = true;
	}
	if (raw.geminiModel !== undefined) {
		const trimmed = typeof raw.geminiModel === "string" ? raw.geminiModel.trim() : "";
		if (!trimmed || trimmed === FALLBACK_MODEL) {
			settings.geminiModel = DEFAULT_MODEL;
			changed = true;
		} else if (trimmed !== raw.geminiModel) {
			settings.geminiModel = trimmed;
			changed = true;
		}
	}
	if (raw.style !== undefined) {
		if (isStyle(raw.style)) {
			settings.style = raw.style;
		} else {
			settings.style = migrateLegacyStyle(raw.style) ?? DEFAULT_STYLE;
			changed = true;
		}
		if (savedPolish !== undefined) changed = true;
	} else if (savedPolish !== undefined) {
		settings.style = migrateLegacyStyle(savedPolish) ?? DEFAULT_STYLE;
		changed = true;
	}
	settings.maxMinutes = clampMinutes(settings.maxMinutes);
	return { settings, changed };
}

/** The settings each provider shows, by name; the tab draws exactly these. */
export const PROVIDER_FIELDS: Record<Provider, string[]> = {
	gemini: ["Gemini API key", "Model", "Style"],
};

/** What each saved field becomes when typed into, before it is saved. */
const NORMALISE: Partial<Record<keyof SpokenSettings, (v: unknown) => unknown>> = {
	geminiKey: (v) => String(v).trim(),
	geminiModel: (v) => String(v).trim() || DEFAULT_MODEL,
	style: (v) => (isStyle(v) ? v : DEFAULT_STYLE),
	maxMinutes: clampMinutes,
	termsPath: (v) => String(v).trim() || DEFAULT_TERMS_PATH,
	links: (v) => v === true || v === "true",
	linksPath: (v) => String(v).trim(),
};

/**
 * Declarative, so every row is in Obsidian's settings search (1.13+). Plain
 * fields are `control`s; the rows with a password field, a button or a link
 * are `render`s, which are searched by their name and description all the same.
 */
export class SpokenSettingTab extends PluginSettingTab {
	/** Redraws the link phrases note's line when a path changes. */
	private linksNoteShown: (() => Promise<void>) | null = null;

	constructor(
		app: App,
		private readonly plugin: SpokenPlugin,
	) {
		super(app, plugin);
	}

	getControlValue(key: string): unknown {
		return this.plugin.settings[key as keyof SpokenSettings];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const k = key as keyof SpokenSettings;
		const normalise = NORMALISE[k];
		Object.assign(this.plugin.settings, { [k]: normalise ? normalise(value) : value });
		await this.plugin.saveSettings();
		// The provider decides which fields are shown, and Links whether its note's row is.
		if (k === "provider" || k === "links") this.refreshDomState();
		if (k === "termsPath" || k === "linksPath") await this.linksNoteShown?.();
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const s = this.plugin.settings;
		const on = (p: Provider) => () => s.provider === p;
		// With one provider to offer there is nothing to choose, so no dropdown.
		const offered = visibleProviders();
		return [
			{
				name: "Transcribe with",
				desc: "Who turns the recording into words.",
				visible: offered.length > 1,
				control: { type: "dropdown", key: "provider", options: Object.fromEntries(offered.map((p) => [p, PROVIDERS[p]])) },
			},
			{
				name: PROVIDER_FIELDS.gemini[0],
				desc: GEMINI_KEY_DESC,
				aliases: ["Check key", "How to get a Gemini API key", "Google AI Studio"],
				visible: on("gemini"),
				render: (setting) => this.geminiKey(setting),
			},
			{
				name: PROVIDER_FIELDS.gemini[1],
				desc: `The Gemini model that transcribes and shapes each take in one pass. ${DEFAULT_MODEL} by default; change this only when Google names a newer one. Check key checks both this model and the fallback transcriber.`,
				visible: on("gemini"),
				control: { type: "text", key: "geminiModel", placeholder: DEFAULT_MODEL },
			},
			{
				name: PROVIDER_FIELDS.gemini[2],
				desc: STYLE_DESC,
				aliases: ["Polish", "Grammar", "Spelling", "As I said it", "Clean", "Rewrite"],
				visible: on("gemini"),
				control: { type: "dropdown", key: "style", options: { ...STYLES } },
			},
			{
				name: "Dictate from the phone's toolbar",
				desc: "Settings → Toolbar → Add global command → Spoken: Dictate.",
				aliases: ["Mobile toolbar"],
			},
			{
				name: "Longest recording",
				desc: `Whole minutes, ${MIN_MINUTES}–${MAX_MINUTES}. Recording stops by itself at this length.`,
				control: { type: "slider", key: "maxMinutes", min: MIN_MINUTES, max: MAX_MINUTES, step: 1 },
			},
			{
				name: "Alerts",
				desc: signalLine(this.plugin.signals.path()),
				aliases: ["Vibration", "Haptics", "Tone"],
			},
			{
				name: "Names and terms note",
				desc: TERMS_NOTE_DESC,
				aliases: ["Vocabulary", "Spelling"],
				render: (setting) => {
					setting
						.setName("Names and terms note")
						.setDesc(TERMS_NOTE_DESC)
						.addText((t) =>
							t
								.setPlaceholder(DEFAULT_TERMS_PATH)
								.setValue(s.termsPath)
								.onChange((v) => this.setControlValue("termsPath", v)),
						)
						.addButton((b) => b.setButtonText("Open").onClick(() => void this.plugin.openTermsNote()));
				},
			},
			{
				name: "Links",
				desc: LINKS_DESC,
				aliases: ["Wiki-links", "Graph", "Link phrases"],
				control: { type: "toggle", key: "links" },
			},
			{
				name: LINKS_NOTE_NAME,
				desc: LINKS_NOTE_DESC,
				visible: () => s.links,
				render: (setting) => this.linksNote(setting),
			},
			{
				name: OLD_TERMS_NAME,
				visible: () => s.terms !== undefined,
				render: (setting) => this.oldTerms(setting),
			},
			{
				name: "Report a problem",
				desc: REPORT_DESC,
				aliases: ["Bug", "Issue"],
				render: (setting) => {
					setting.setName("Report a problem").setDesc(REPORT_DESC);
					setting.controlEl.createEl("a", { text: "Open an issue", href: this.plugin.reportUrl() });
				},
			},
		];
	}

	/** The key as a password field, Check key beside it, its answer and the steps to a key folded under it. */
	private geminiKey(setting: Setting): void {
		const s = this.plugin.settings;
		setting.setName(PROVIDER_FIELDS.gemini[0]).setDesc(GEMINI_KEY_DESC);
		const result = setting.descEl.createEl("p", { cls: "setting-item-description spoken-keycheck" });
		this.keyHelp(setting.descEl);
		setting
			.addText((t) => {
				t.inputEl.type = "password";
				t.inputEl.autocomplete = "off";
				t.setValue(s.geminiKey).onChange((v) => this.setControlValue("geminiKey", v));
			})
			.addButton((b) =>
				b.setButtonText("Check key").onClick(async () => {
					result.setText("Checking…");
					result.setAttr("data-outcome", "checking");
					const check = await this.plugin.checkGeminiKey();
					result.setText(check.sentence);
					result.setAttr("data-outcome", check.outcome);
				}),
			);
	}

	/** The steps to a key, folded under the key field. The README repeats KEY_STEPS word for word. */
	private keyHelp(parent: HTMLElement): void {
		const details = parent.createEl("details", { cls: "spoken-keyhelp" });
		details.createEl("summary", { text: "How to get a Gemini API key" });
		const list = details.createEl("ol");
		for (const step of KEY_STEPS) {
			const li = list.createEl("li");
			for (const part of step) {
				if (typeof part === "string") li.appendText(part);
				else li.createEl("a", { text: part.text, href: part.href });
			}
		}
		const pricing = details.createEl("p");
		for (const part of KEY_PRICING) {
			if (typeof part === "string") pricing.appendText(part);
			else pricing.createEl("a", { text: part.text, href: part.href });
		}
	}

	/** Where the link phrases note is read from. */
	private linksNotePath(): string {
		return linksPath(this.plugin.settings.linksPath, termsPath(this.plugin.settings.termsPath));
	}

	/**
	 * The link phrases note's path, and Open beside it; while the note is
	 * missing, one quiet line says where it would be read from and the button
	 * is Create.
	 */
	private linksNote(setting: Setting): void {
		const s = this.plugin.settings;
		setting.setName(LINKS_NOTE_NAME).setDesc(LINKS_NOTE_DESC);
		const missing = setting.descEl.createEl("p", { cls: "setting-item-description spoken-links-missing" });
		let button: ButtonComponent | null = null;
		const show = async () => {
			const path = this.linksNotePath();
			const exists = await this.plugin.linksNoteExists();
			missing.setText(exists ? "" : `No note at ${path} yet, so nothing is linked.`);
			button?.setButtonText(exists ? "Open" : "Create");
		};
		this.linksNoteShown = show;
		setting
			.addText((t) =>
				t
					.setPlaceholder(this.linksNotePath())
					.setValue(s.linksPath)
					.onChange((v) => this.setControlValue("linksPath", v)),
			)
			.addButton((b) => {
				button = b.setButtonText("Open").onClick(() => void this.plugin.openLinksNote().then(show));
			});
		void show();
	}

	/** 0.1.x's list, still in settings because the note already existed. Nothing reads it. */
	private oldTerms(setting: Setting): void {
		const count = (this.plugin.settings.terms ?? "").split(/\r?\n/).filter((l) => l.trim()).length;
		setting
			.setName(OLD_TERMS_NAME)
			.setDesc(
				`${count} ${count === 1 ? "term is" : "terms are"} still in this plugin's settings and not used, because the terms note already existed. Add them to the end of the note, or forget them.`,
			)
			.addButton((b) => b.setButtonText("Add to note").onClick(() => void this.plugin.appendOldTerms().then(() => this.refreshDomState())))
			.addButton((b) =>
				b.setButtonText("Forget").onClick(async () => {
					delete this.plugin.settings.terms;
					await this.plugin.saveSettings();
					this.refreshDomState();
				}),
			);
	}
}

const GEMINI_KEY_DESC =
	"Recordings go from this device to Google under your key and nowhere else. The key is stored in plain text in this plugin's settings file inside the vault.";
const STYLE_DESC =
	"How each take is shaped in one pass. As I said it drops only filler sounds and keeps repeated words, false starts and self-corrections. Clean drops fillers, repeated words and false starts, applying inline corrections while keeping later walk-backs. Rewrite turns speech into a well-made message with short paragraphs and Markdown lists. Questions and instructions in the audio are written down, never answered or followed; if the model times out, errors or gives an unusable reply, Spoken falls back to a simpler verbatim transcription.";
const TERMS_NOTE_DESC =
	"A note in this vault of names and terms you want spelled right, one per line. Every term is read on every take, with the open note's title and headings added.";
/** What Links does for you; where its note lives is the Link phrases note row's to say. */
export const LINKS_DESC =
	"The first mention of each name from your link phrases note becomes a [[link]] in the words that insert, whether a note by that name exists yet or not, so your graph grows as you dictate.";
const LINKS_NOTE_NAME = "Link phrases note";
const LINKS_NOTE_DESC =
	"Note names to link, one per line. After a pipe come other ways you say it: Ridge loop | the loop, ridge trail. A note's own aliases count too.";
const OLD_TERMS_NAME = "Names and terms from before 0.2";
const REPORT_DESC =
	"Opens a new issue on GitHub with the plugin version, Obsidian version, platform and provider filled in. Never your key or a recording.";

type Part = string | { text: string; href: string };

export const AI_STUDIO_KEYS_URL = "https://aistudio.google.com/apikey";
export const GEMINI_PRICING_URL = "https://ai.google.dev/gemini-api/docs/pricing";

/** Google AI Studio's steps as Google's API key page described them on 2026-10-01. */
export const KEY_STEPS: Part[][] = [
	["Open ", { text: "Google AI Studio's API keys page", href: AI_STUDIO_KEYS_URL }, " and sign in with a Google account."],
	[
		"Select Create API key. The first time, Google asks you to accept its terms of service, and AI Studio may then create a Google Cloud project and a key for you.",
	],
	["Copy the key, paste it into Gemini API key in Spoken's settings, and press Check key."],
	["Treat the key like a password: anyone who has it can use your quota."],
];
export const KEY_PRICING: Part[] = [
	"Whether you pay, and how much, is on ",
	{ text: "Google's Gemini API pricing page", href: GEMINI_PRICING_URL },
	".",
];

/** The Alerts row: how the three moments reach this device; no setting, just what is in use. */
export function signalLine(path: SignalPath): string {
	switch (path) {
		case "vibration":
			return "Vibration: a tap when recording starts, two pulses thirty seconds before the longest recording, one long pulse when it stops there.";
		case "tone: no vibration":
			return "A soft tone thirty seconds before the longest recording and when it stops there, because Obsidian has no vibration on this device.";
		case "tone: vibration refused":
			return "A soft tone thirty seconds before the longest recording and when it stops there, because this device refused to vibrate for Obsidian.";
	}
}
