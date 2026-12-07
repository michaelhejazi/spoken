// The Gemini implementation of Transcriber: the take goes straight from the
// device to Google's Interactions API under the user's own key.
// One pass on gemini-3.8-flash (with the style prompt and every term, store: false,
// default thinking) within a 6 s + 12 s/min ceiling (cap 300 s); if that times
// out, errors, or fails the reply guard, the same audio falls back to
// gemini-3.5-transcribe in verbatim mode (up to 100 terms, device BCP-47
// language, retrying without vocabulary then without language on 400).
// docs/gemini-request.md says what is sent and why.

import {
	DEFAULT_MODEL,
	FALLBACK_MODEL,
	GEMINI_ENDPOINT,
	WHY_BAD_KEY,
	WHY_NOT_FINISHED,
	WHY_OVERLOADED,
	WHY_RATE_LIMITED,
	WHY_TOO_LARGE,
	WHY_TOO_SLOW,
	WHY_UNREACHABLE,
	WHY_UNREADABLE,
	capVocabulary,
	cleanLanguageTag,
	fallbackBody,
	flashWaitMs,
	guardReply,
	onePassBody,
	outputText,
	whyError,
	whyUnknownModel,
} from "./gemini-request";
import { HttpClient, HttpRequest, HttpResponse, WAIT_MS, parseJson, send } from "./http";
import { TranscribeError, TranscribeOptions, Transcriber, Transcript } from "./transcriber";

export {
	DEFAULT_MODEL,
	DEFAULT_STYLE,
	FALLBACK_MODEL,
	FLASH_BASE_WAIT_MS,
	FLASH_MAX_WAIT_MS,
	FLASH_PER_MINUTE_WAIT_MS,
	GEMINI_ENDPOINT,
	PROMPT_COMMON,
	PROMPT_OUTPUT,
	PROMPT_TERMS_HEADER,
	STYLES,
	STYLE_PROMPTS,
	WHY_BAD_KEY,
	WHY_EMPTY,
	WHY_NOT_FINISHED,
	WHY_OVERLOADED,
	WHY_RATE_LIMITED,
	WHY_REPLY,
	WHY_SILENCE,
	WHY_TOO_LARGE,
	WHY_TOO_SLOW,
	WHY_UNREACHABLE,
	WHY_UNREADABLE,
	capVocabulary,
	cleanLanguageTag,
	fallbackBody,
	flashWaitMs,
	geminiMime,
	guardReply,
	isStyle,
	onePassBody,
	outputText,
	stylePrompt,
	toBase64,
	whyError,
	whyUnknownModel,
} from "./gemini-request";
export type { AudioData, FallbackBody, OnePassBody, Style } from "./gemini-request";

export interface GeminiConfig {
	key: string;
	model: string;
}

export interface GeminiOptions {
	/** Wait for the fallback verbatim call (ms); defaults to WAIT_MS (150 s). */
	fallbackWaitMs?: number;
	/** Override the one-pass timeout ceiling (ms, or fn of durationMs); defaults to flashWaitMs. */
	flashWaitMs?: number | ((durationMs: number) => number);
	/** Tests point this at test/fake-gemini.mjs; the plugin never changes it. */
	endpoint?: string;
	/** Device language getter for the fallback's language_codes; defaults to navigator.language. */
	language?: () => string | null | undefined;
}

export const NO_KEY = "Paste your Gemini API key in Spoken's settings.";
export const BAD_KEY = "Google didn't accept the API key. Check it in Spoken's settings.";
export const RATE_LIMITED = "Gemini is limiting requests on this key. Wait a moment and try again.";
export const NOT_FINISHED = "Gemini didn't finish transcribing the recording. Try again.";
export const MODEL_FAILED = "Gemini failed to transcribe the recording. Try again.";
export const OVERLOADED = "Gemini is overloaded right now. Try again in a moment.";
export const UNREACHABLE = "Google couldn't be reached. The recording is still here.";
export const TOO_SLOW = "Gemini took too long to answer. The recording is still here.";
export const NO_WORDS = "No words were heard in the recording.";
export const TOO_LARGE = "The recording is too large to send to Gemini in one request.";
export const UNREADABLE = "Gemini answered with something that isn't a transcript.";
export const unknownModel = (model: string): string =>
	`Gemini has no model called "${model}". Check the model name in Spoken's settings.`;

/** The device's language as a clean BCP-47 tag, or null when missing or noisy. */
export function deviceLanguage(): string | null {
	return cleanLanguageTag(typeof navigator !== "undefined" ? navigator.language : undefined);
}

export class GeminiTranscriber implements Transcriber {
	private readonly fallbackWaitMs: number;
	private readonly onePassWait: (durationMs: number) => number;
	private readonly endpoint: string;
	private readonly language: () => string | null | undefined;

	constructor(
		private readonly config: () => GeminiConfig,
		private readonly http: HttpClient,
		options: GeminiOptions = {},
	) {
		this.fallbackWaitMs = options.fallbackWaitMs ?? WAIT_MS;
		const fw = options.flashWaitMs;
		this.onePassWait = typeof fw === "number" ? () => fw : (fw ?? flashWaitMs);
		this.endpoint = options.endpoint ?? GEMINI_ENDPOINT;
		this.language = options.language ?? deviceLanguage;
	}

	async transcribe(audio: ArrayBuffer, mimeType: string, terms: string[], options: TranscribeOptions): Promise<Transcript> {
		const key = this.config().key.trim();
		const model = this.config().model.trim() || DEFAULT_MODEL;
		if (!key) throw new TranscribeError(NO_KEY, 0);

		const attempt = await this.tryOnePass(key, model, audio, mimeType, terms, options);
		if (attempt.ok) return attempt.transcript;
		return this.fallback(key, audio, mimeType, terms, attempt.why);
	}

	private async tryOnePass(
		key: string,
		model: string,
		audio: ArrayBuffer,
		mimeType: string,
		terms: string[],
		options: TranscribeOptions,
	): Promise<{ ok: true; transcript: Transcript } | { ok: false; why: string }> {
		const body = onePassBody(model, options.style, audio, mimeType, terms);
		let res: HttpResponse;
		try {
			res = await this.post(key, body, this.onePassWait(options.durationMs), {
				unreachable: WHY_UNREACHABLE,
				tooSlow: WHY_TOO_SLOW,
			});
		} catch (e) {
			return { ok: false, why: e instanceof TranscribeError ? e.message : WHY_UNREACHABLE };
		}
		if (res.status !== 200) {
			return { ok: false, why: flashFailureReason(res.status, errorOf(res.text), model) };
		}
		const json = parseJson(res.text);
		if (!json) return { ok: false, why: WHY_UNREADABLE };
		if (json.status !== "completed") return { ok: false, why: WHY_NOT_FINISHED };
		const text = outputText(json).trim();
		const why = guardReply(text);
		if (why) return { ok: false, why };
		const biased = terms.some((t) => t.trim().length > 0);
		return { ok: true, transcript: { text, biased } };
	}

	private async fallback(
		key: string,
		audio: ArrayBuffer,
		mimeType: string,
		terms: string[],
		why: string,
	): Promise<Transcript> {
		let vocab = capVocabulary(terms);
		let lang = cleanLanguageTag(this.language());
		const sentences = { unreachable: UNREACHABLE, tooSlow: TOO_SLOW };

		while (true) {
			const res = await this.post(key, fallbackBody(audio, mimeType, vocab, lang), this.fallbackWaitMs, sentences);
			if (res.status === 400) {
				const err = errorOf(res.text);
				if (!isKeyError(res.status, err) && !isTooLargeError(res.status, err)) {
					if (vocab.length > 0) {
						vocab = [];
						continue;
					}
					if (lang !== null) {
						lang = null;
						continue;
					}
				}
			}
			return this.readFallback(res, vocab.length > 0, why);
		}
	}

	private post(
		key: string,
		body: object,
		waitMs: number,
		sentences: { unreachable: string; tooSlow: string },
	): Promise<HttpResponse> {
		const request: HttpRequest = {
			url: this.endpoint,
			method: "POST",
			contentType: "application/json",
			body: JSON.stringify(body),
			headers: { "x-goog-api-key": key },
			throw: false,
		};
		return send(this.http, request, waitMs, sentences);
	}

	private readFallback(res: HttpResponse, biased: boolean, fallback: string): Transcript {
		if (res.status !== 200) throw new TranscribeError(failure(res.status, errorOf(res.text), FALLBACK_MODEL), res.status);
		const body = parseJson(res.text);
		if (!body) throw new TranscribeError(UNREADABLE, 200);
		if (body.status !== "completed") throw new TranscribeError(NOT_FINISHED, 200);
		const text = outputText(body).trim();
		if (!text) throw new TranscribeError(NO_WORDS, 200);
		return { text, biased, fallback };
	}
}

interface GoogleError {
	message: string;
	/** Google's status name, e.g. INVALID_ARGUMENT, RESOURCE_EXHAUSTED. */
	status: string;
}

function errorOf(text: string): GoogleError {
	const err = parseJson(text)?.error as Record<string, unknown> | undefined;
	return {
		message: typeof err?.message === "string" ? err.message : "",
		status: typeof err?.status === "string" ? err.status : "",
	};
}

// Google answers a wrong key with 400 INVALID_ARGUMENT "API key not valid", not 401.
function isKeyError(status: number, err: GoogleError): boolean {
	return status === 401 || status === 403 || /api key/i.test(err.message);
}

function isTooLargeError(status: number, err: GoogleError): boolean {
	return status === 413 || /too large|exceeds|payload size/i.test(err.message);
}

function flashFailureReason(status: number, err: GoogleError, model: string): string {
	if (isKeyError(status, err)) return WHY_BAD_KEY;
	if (status === 429 || err.status === "RESOURCE_EXHAUSTED") return WHY_RATE_LIMITED;
	if (isTooLargeError(status, err)) return WHY_TOO_LARGE;
	if (status === 404) return whyUnknownModel(model);
	if (status === 503) return WHY_OVERLOADED;
	if (status === 504) return WHY_TOO_SLOW;
	return whyError(status);
}

/** A sentence for the user for each way Gemini says no. Never a bare code. */
function failure(status: number, err: GoogleError, model: string): string {
	if (isKeyError(status, err)) return BAD_KEY;
	if (status === 429 || err.status === "RESOURCE_EXHAUSTED") return RATE_LIMITED;
	if (isTooLargeError(status, err)) return TOO_LARGE;
	if (status === 404) return unknownModel(model);
	if (status === 503) return OVERLOADED;
	if (status === 504) return TOO_SLOW;
	if (status >= 500) return MODEL_FAILED;
	return err.message
		? `Gemini couldn't transcribe the recording: ${err.message}`
		: `Gemini answered with an error (${status}).`;
}
