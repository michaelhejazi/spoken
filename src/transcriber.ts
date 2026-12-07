// The one seam between the sheet and whoever turns audio into words.
// The sheet knows only this interface; makeTranscriber() in src/provider.ts
// constructs GeminiTranscriber (src/gemini.ts) from the provider setting.
// Another provider is another class there and touches nothing in the sheet.

import type { Style } from "./gemini-request";

export interface TranscribeOptions {
	/** The shaping style for this take. */
	style: Style;
	/** Recording length in milliseconds, used to size the one-pass timeout ceiling. */
	durationMs: number;
}

export interface Transcript {
	/** The cleaned words. */
	text: string;
	/** Whether the names and terms were sent with the request that answered. */
	biased: boolean;
	/** Present when the one-pass model fell back to the simpler verbatim transcriber: the reason why. */
	fallback?: string;
}

export interface Transcriber {
	transcribe(audio: ArrayBuffer, mimeType: string, terms: string[], options: TranscribeOptions): Promise<Transcript>;
}

/** A failure with the sentence to show the user as it is. Never a bare code. */
export class TranscribeError extends Error {
	constructor(
		message: string,
		/** HTTP status, or 0 when the server was not reached or did not answer in time. */
		readonly status: number,
	) {
		super(message);
		this.name = "TranscribeError";
	}
}
