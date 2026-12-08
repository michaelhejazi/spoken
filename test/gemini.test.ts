import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
	BAD_KEY,
	DEFAULT_MODEL,
	FALLBACK_MODEL,
	GeminiOptions,
	GeminiTranscriber,
	MODEL_FAILED,
	NOT_FINISHED,
	NO_KEY,
	NO_WORDS,
	OVERLOADED,
	RATE_LIMITED,
	STYLE_PROMPTS,
	TOO_LARGE,
	TOO_SLOW,
	UNREACHABLE,
	UNREADABLE,
	WHY_EMPTY,
	WHY_NOT_FINISHED,
	WHY_OVERLOADED,
	WHY_RATE_LIMITED,
	WHY_REPLY,
	WHY_SILENCE,
	WHY_TOO_SLOW,
	WHY_UNREADABLE,
	onePassBody,
	unknownModel,
	whyError,
	whyUnknownModel,
} from "../src/gemini";
import { linkText } from "../src/links";
import { TranscribeError, TranscribeOptions } from "../src/transcriber";
import { allTerms } from "../src/vocabulary";
import { FakeGemini, completed, startFakeGemini } from "./fake-gemini.mjs";
import { fetchClient } from "./fetch-client";

let fake: FakeGemini;
beforeAll(async () => {
	fake = await startFakeGemini();
});
afterAll(() => fake.close());
beforeEach(() => {
	fake.rejectVocabulary = false;
	fake.rejectLanguage = false;
});

const audio = new Uint8Array([1, 2, 3, 4, 5, 250, 251, 252]).buffer;
const opts = (style: TranscribeOptions["style"] = "clean", durationMs = 30_000): TranscribeOptions => ({ style, durationMs });
const gemini = (key = fake.key, model = DEFAULT_MODEL, extra: GeminiOptions = {}) =>
	new GeminiTranscriber(() => ({ key, model }), fetchClient, {
		endpoint: fake.url,
		language: () => "en-US",
		...extra,
	});

const NOTE_TERMS = Array.from({ length: 140 }, (_, i) => (i === 61 ? "Vexo" : `Term ${i + 1}`));
const ALL_TERMS = allTerms(NOTE_TERMS, "Trail notes", ["Garden"]);
const googleError = (code: number, status: string, message: string) => ({ error: { code, status, message } });

async function failure(p: Promise<unknown>): Promise<TranscribeError> {
	try {
		await p;
	} catch (e) {
		expect(e).toBeInstanceOf(TranscribeError);
		return e as TranscribeError;
	}
	throw new Error("expected a failure");
}

describe("one-pass Gemini Flash requests", () => {
	it.each(["said", "clean", "rewrite"] as const)("sends one /v1beta/interactions call for style %s with every term (no 100 cap)", async (style) => {
		const before = fake.requests.length;
		const res = await gemini().transcribe(audio, "audio/webm;codecs=opus", ALL_TERMS, opts(style));
		expect(res).toEqual({ text: "Fake transcript of 8 bytes of audio/webm.", biased: true });
		expect(fake.requests.length - before).toBe(1);

		const req = fake.requests.at(-1)!;
		expect(req.method).toBe("POST");
		expect(req.url).toBe("/v1beta/interactions");
		expect(req.headers["x-goog-api-key"]).toBe(fake.key);
		expect(req.headers["content-type"]).toBe("application/json");
		expect(req.headers.authorization).toBeUndefined();
		expect(req.json).toEqual(onePassBody(DEFAULT_MODEL, style, audio, "audio/webm;codecs=opus", ALL_TERMS));
		expect(req.json.store).toBe(false);
		expect(req.json.generation_config).toBeUndefined();
		expect(req.json.system_instruction.startsWith(STYLE_PROMPTS[style])).toBe(true);
		expect(req.json.system_instruction).toContain("Vexo");
		expect(req.json.system_instruction).toContain("Term 140");
		expect(req.json.system_instruction).toContain("Trail notes");
		expect(req.json.system_instruction).toContain("Garden");
	});

	it("reports biased false when there are no terms", async () => {
		const res = await gemini().transcribe(audio, "audio/webm;codecs=opus", [], opts());
		expect(res.biased).toBe(false);
		expect(res.fallback).toBeUndefined();
	});

	it("sends iOS audio/mp4 as audio/m4a, base64 unchanged", async () => {
		const res = await gemini().transcribe(audio, "audio/mp4", [], opts());
		expect(res.text).toBe("Fake transcript of 8 bytes of audio/m4a.");
		expect(fake.requests.at(-1)!.json.input[0]).toEqual({ type: "audio", mime_type: "audio/m4a", data: "AQIDBAX6+/w=" });
	});

	it("encodes a take larger than one base64 slice exactly", async () => {
		const big = new Uint8Array(100_000).map((_, i) => i % 256);
		const res = await gemini().transcribe(big.buffer, "audio/webm", [], opts());
		expect(res.text).toBe("Fake transcript of 100000 bytes of audio/webm.");
		expect(fake.requests.at(-1)!.json.input[0].data).toBe(Buffer.from(big).toString("base64"));
	});

	it("uses the configured model, and defaults to gemini-3.8-flash when blank", async () => {
		fake.respondNext(200, completed("gemini-9-flash", [], "Custom model answer."));
		const custom = await gemini(fake.key, "gemini-9-flash").transcribe(audio, "audio/webm", [], opts());
		expect(custom.text).toBe("Custom model answer.");
		expect(fake.requests.at(-1)!.json.model).toBe("gemini-9-flash");

		await gemini(fake.key, "  ").transcribe(audio, "audio/webm", [], opts());
		expect(fake.requests.at(-1)!.json.model).toBe(DEFAULT_MODEL);
	});

	it("does not call Google when there is no key", async () => {
		const before = fake.requests.length;
		const e = await failure(gemini(" ").transcribe(audio, "audio/webm", [], opts()));
		expect(e.message).toBe(NO_KEY);
		expect(fake.requests.length).toBe(before);
	});

	it("reads only model_output text, skipping thought steps", async () => {
		fake.respondNext(200, {
			status: "completed",
			steps: [
				{ type: "thought", content: [{ type: "text", text: "thinking about punctuation" }] },
				{ type: "model_output", content: [{ type: "text", text: "Walked the " }, { type: "audio" }, { type: "text", text: "ridge." }] },
			],
		});
		const res = await gemini().transcribe(audio, "audio/webm", [], opts());
		expect(res).toEqual({ text: "Walked the ridge.", biased: false });
	});

	it("passes durationMs to the ceiling function", async () => {
		const seen: number[] = [];
		await gemini(fake.key, DEFAULT_MODEL, {
			flashWaitMs: (ms) => {
				seen.push(ms);
				return 2_000;
			},
		}).transcribe(audio, "audio/webm", [], opts("clean", 92_000));
		expect(seen).toEqual([92_000]);
	});
});

describe("ceiling and verbatim fallback", () => {
	it("timeout fallback: when Flash misses its ceiling, sends the same audio to gemini-3.5-transcribe in verbatim mode with 100 terms and language_codes", async () => {
		const before = fake.requests.length;
		fake.respondNext(200, completed(DEFAULT_MODEL, [], "Too slow."), 300);
		const res = await gemini(fake.key, DEFAULT_MODEL, { flashWaitMs: 40, language: () => "en-GB" }).transcribe(
			audio,
			"audio/webm;codecs=opus",
			ALL_TERMS,
			opts("clean", 10_000),
		);
		expect(res).toEqual({
			text: "Fake verbatim transcript of 8 bytes of audio/webm.",
			biased: true,
			fallback: WHY_TOO_SLOW,
		});
		const sent = fake.requests.slice(before);
		expect(sent).toHaveLength(2);
		expect(sent[0].json.model).toBe(DEFAULT_MODEL);
		expect(sent[1].json.model).toBe(FALLBACK_MODEL);
		expect(sent[1].json.input).toEqual(sent[0].json.input);
		expect(sent[1].json.generation_config).toEqual({
			transcription_config: {
				mode: "verbatim",
				custom_vocabulary: ALL_TERMS.slice(0, 100),
				language_codes: ["en-GB"],
			},
		});
	});

	it("error fallbacks: 500, 503, 429, 404 (unknown model), non-JSON and unfinished interaction all fall back with the reason", async () => {
		fake.respondNext(500, googleError(500, "INTERNAL", "Internal error."));
		expect((await gemini().transcribe(audio, "audio/webm", [], opts())).fallback).toBe(whyError(500));

		fake.respondNext(503, googleError(503, "UNAVAILABLE", "Overloaded."));
		expect((await gemini().transcribe(audio, "audio/webm", [], opts())).fallback).toBe(WHY_OVERLOADED);

		fake.respondNext(429, googleError(429, "RESOURCE_EXHAUSTED", "Quota exceeded."));
		expect((await gemini().transcribe(audio, "audio/webm", [], opts())).fallback).toBe(WHY_RATE_LIMITED);

		expect((await gemini(fake.key, "gemini-0-nonesuch").transcribe(audio, "audio/webm", [], opts())).fallback).toBe(
			whyUnknownModel("gemini-0-nonesuch"),
		);

		fake.respondNext(200, "<html>captive portal</html>");
		expect((await gemini().transcribe(audio, "audio/webm", [], opts())).fallback).toBe(WHY_UNREADABLE);

		for (const status of ["failed", "incomplete", "in_progress", "cancelled"]) {
			fake.respondNext(200, { status, steps: [{ type: "model_output", content: [{ type: "text", text: "half" }] }] });
			expect((await gemini().transcribe(audio, "audio/webm", [], opts())).fallback).toBe(WHY_NOT_FINISHED);
		}
	});

	it("reply guard fallbacks: empty, silence marker, preface and refusal all trigger verbatim fallback", async () => {
		fake.respondNext(200, completed(DEFAULT_MODEL, [], "   "));
		expect((await gemini().transcribe(audio, "audio/webm", [], opts())).fallback).toBe(WHY_EMPTY);

		fake.respondNext(200, completed(DEFAULT_MODEL, [], "[silence]"));
		expect((await gemini().transcribe(audio, "audio/webm", [], opts())).fallback).toBe(WHY_SILENCE);

		fake.respondNext(200, completed(DEFAULT_MODEL, [], "Here's the transcription:\n\nWalked the ridge."));
		expect((await gemini().transcribe(audio, "audio/webm", [], opts())).fallback).toBe(WHY_REPLY);

		fake.respondNext(200, completed(DEFAULT_MODEL, [], "I'm sorry, I can't transcribe this audio."));
		expect((await gemini().transcribe(audio, "audio/webm", [], opts())).fallback).toBe(WHY_REPLY);
	});

	it("omits language_codes on fallback when the device language is not a clean BCP-47 tag", async () => {
		fake.respondNext(500, googleError(500, "INTERNAL", "boom"));
		await gemini(fake.key, DEFAULT_MODEL, { language: () => "POSIX" }).transcribe(audio, "audio/webm", ["Bramblewick"], opts());
		expect(fake.requests.at(-1)!.json.generation_config.transcription_config).toEqual({
			mode: "verbatim",
			custom_vocabulary: ["Bramblewick"],
		});
	});

	it("fallback 400 retries: drops vocabulary first (keeping language), then drops language", async () => {
		// Vocabulary refused: keeps language_codes, reports biased false.
		fake.rejectVocabulary = true;
		let before = fake.requests.length;
		fake.respondNext(500, googleError(500, "INTERNAL", "boom"));
		const first = await gemini().transcribe(audio, "audio/webm", ["Bramblewick"], opts());
		expect(first).toEqual({
			text: "Fake verbatim transcript of 8 bytes of audio/webm.",
			biased: false,
			fallback: whyError(500),
		});
		let sent = fake.requests.slice(before);
		expect(sent).toHaveLength(3); // 1 Flash + 2 fallback
		expect(sent[1].json.generation_config.transcription_config).toEqual({
			mode: "verbatim",
			custom_vocabulary: ["Bramblewick"],
			language_codes: ["en-US"],
		});
		expect(sent[2].json.generation_config.transcription_config).toEqual({
			mode: "verbatim",
			language_codes: ["en-US"],
		});

		// Language refused when vocabulary is also present: drops vocab first, then language.
		fake.rejectVocabulary = false;
		fake.rejectLanguage = true;
		before = fake.requests.length;
		fake.respondNext(500, googleError(500, "INTERNAL", "boom"));
		const second = await gemini().transcribe(audio, "audio/webm", ["Bramblewick"], opts());
		expect(second.biased).toBe(false);
		expect(second.fallback).toBe(whyError(500));
		sent = fake.requests.slice(before);
		expect(sent).toHaveLength(4); // 1 Flash + 3 fallback
		expect(sent[1].json.generation_config.transcription_config).toEqual({
			mode: "verbatim",
			custom_vocabulary: ["Bramblewick"],
			language_codes: ["en-US"],
		});
		expect(sent[2].json.generation_config.transcription_config).toEqual({
			mode: "verbatim",
			language_codes: ["en-US"],
		});
		expect(sent[3].json.generation_config.transcription_config).toEqual({
			mode: "verbatim",
		});

		// Language refused with no vocabulary: drops language in one retry.
		before = fake.requests.length;
		fake.respondNext(500, googleError(500, "INTERNAL", "boom"));
		await gemini().transcribe(audio, "audio/webm", [], opts());
		sent = fake.requests.slice(before);
		expect(sent).toHaveLength(3); // 1 Flash + 2 fallback
		expect(sent[1].json.generation_config.transcription_config).toEqual({ mode: "verbatim", language_codes: ["en-US"] });
		expect(sent[2].json.generation_config.transcription_config).toEqual({ mode: "verbatim" });
	});

	it("stops fallback retrying immediately on a non-400 status", async () => {
		const before = fake.requests.length;
		fake.respondNext(500, googleError(500, "INTERNAL", "flash failed"));
		fake.respondNext(400, googleError(400, "INVALID_ARGUMENT", "Bad custom_vocabulary."));
		fake.respondNext(429, googleError(429, "RESOURCE_EXHAUSTED", "Quota exceeded."));
		const e = await failure(gemini().transcribe(audio, "audio/webm", ["Bramblewick"], opts()));
		expect(e.message).toBe(RATE_LIMITED);
		expect(fake.requests.length - before).toBe(3); // 1 Flash + 2 fallback (no 3rd)
	});

	it("links apply cleanly over both one-pass and fallback transcripts", async () => {
		const phrases = [{ target: "Ridge loop", aliases: ["the loop"] }, { target: "Vexo", aliases: ["vekso"] }];

		fake.respondNext(200, completed(DEFAULT_MODEL, [], "Walked the loop before calling Vexo."));
		const onePass = await gemini().transcribe(audio, "audio/webm", ["Vexo"], opts("clean"));
		expect(onePass.fallback).toBeUndefined();
		expect(linkText(onePass.text, phrases)).toBe("Walked [[Ridge loop|the loop]] before calling [[Vexo]].");

		fake.respondNext(500, googleError(500, "INTERNAL", "boom"));
		fake.respondNext(200, completed(FALLBACK_MODEL, [], "walked the loop before calling vekso"));
		const fellBack = await gemini().transcribe(audio, "audio/webm", ["Vexo"], opts("clean"));
		expect(fellBack.fallback).toBe(whyError(500));
		expect(linkText(fellBack.text, phrases)).toBe("walked [[Ridge loop|the loop]] before calling [[Vexo|vekso]]");
	});
});

describe("when both one-pass and fallback fail, each error becomes a sentence", () => {
	const bothFail = (status: number, body: unknown) => {
		fake.respondNext(status, body);
		fake.respondNext(status, body);
	};

	it("a wrong key: Google's 400 'API key not valid' is not retried for vocab/language", async () => {
		const before = fake.requests.length;
		const e = await failure(gemini("wrong-key").transcribe(audio, "audio/webm", ["Bramblewick"], opts()));
		expect(e.message).toBe(BAD_KEY);
		expect(e.status).toBe(400);
		expect(fake.requests.length - before).toBe(2); // 1 Flash + 1 fallback, no vocab/lang retries
	});

	for (const status of [401, 403]) {
		it(`a refused key: ${status}`, async () => {
			bothFail(status, googleError(status, "PERMISSION_DENIED", "Permission denied."));
			expect((await failure(gemini().transcribe(audio, "audio/webm", [], opts()))).message).toBe(BAD_KEY);
		});
	}

	it("rate-limiting: 429 RESOURCE_EXHAUSTED", async () => {
		bothFail(429, googleError(429, "RESOURCE_EXHAUSTED", "Resource has been exhausted."));
		const e = await failure(gemini().transcribe(audio, "audio/webm", [], opts()));
		expect(e.message).toBe(RATE_LIMITED);
		expect(e.status).toBe(429);
	});

	it("too large: 413, or a 400 mentioning payload size (no vocab/language retry)", async () => {
		bothFail(413, "<html>Request Entity Too Large</html>");
		expect((await failure(gemini().transcribe(audio, "audio/webm", [], opts()))).message).toBe(TOO_LARGE);

		const before = fake.requests.length;
		bothFail(400, googleError(400, "INVALID_ARGUMENT", "Request payload size exceeds the limit: 20971520 bytes."));
		expect((await failure(gemini().transcribe(audio, "audio/webm", ["Bramblewick"], opts()))).message).toBe(TOO_LARGE);
		expect(fake.requests.length - before).toBe(2);
	});

	it("unknown fallback model: 404 names it", async () => {
		bothFail(404, googleError(404, "NOT_FOUND", "not found."));
		const e = await failure(gemini().transcribe(audio, "audio/webm", [], opts()));
		expect(e.message).toBe(unknownModel(FALLBACK_MODEL));
	});

	it("Google failing: 500, 503, 504", async () => {
		bothFail(500, googleError(500, "INTERNAL", "Internal error."));
		expect((await failure(gemini().transcribe(audio, "audio/webm", [], opts()))).message).toBe(MODEL_FAILED);
		bothFail(503, googleError(503, "UNAVAILABLE", "Overloaded."));
		expect((await failure(gemini().transcribe(audio, "audio/webm", [], opts()))).message).toBe(OVERLOADED);
		bothFail(504, "<html>Gateway timeout</html>");
		expect((await failure(gemini().transcribe(audio, "audio/webm", [], opts()))).message).toBe(TOO_SLOW);
	});

	it("no words heard: Flash silent/empty and verbatim empty gives NO_WORDS", async () => {
		fake.respondNext(200, completed(DEFAULT_MODEL, [], "[silence]"));
		fake.respondNext(200, { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "  " }] }] });
		expect((await failure(gemini().transcribe(audio, "audio/webm", [], opts()))).message).toBe(NO_WORDS);
	});

	it("fallback unfinished or non-JSON", async () => {
		fake.respondNext(500, googleError(500, "INTERNAL", "boom"));
		fake.respondNext(200, { status: "incomplete", steps: [] });
		expect((await failure(gemini().transcribe(audio, "audio/webm", [], opts()))).message).toBe(NOT_FINISHED);

		fake.respondNext(500, googleError(500, "INTERNAL", "boom"));
		fake.respondNext(200, "<html>captive portal</html>");
		expect((await failure(gemini().transcribe(audio, "audio/webm", [], opts()))).message).toBe(UNREADABLE);
	});

	it("Google unreachable: says so and keeps the take", async () => {
		const e = await failure(
			gemini(fake.key, DEFAULT_MODEL, { endpoint: "http://127.0.0.1:9/v1beta/interactions" }).transcribe(audio, "audio/webm", [], opts()),
		);
		expect(e.message).toBe(UNREACHABLE);
		expect(e.status).toBe(0);
	});

	it("both slower than their waits: gives up with TOO_SLOW", async () => {
		fake.respondNext(200, completed(DEFAULT_MODEL, [], "late"), 300);
		fake.respondNext(200, completed(FALLBACK_MODEL, [], "also late"), 300);
		const e = await failure(
			gemini(fake.key, DEFAULT_MODEL, { flashWaitMs: 40, fallbackWaitMs: 40 }).transcribe(audio, "audio/webm", [], opts()),
		);
		expect(e.message).toBe(TOO_SLOW);
		expect(e.status).toBe(0);
	});

	it("generic 400 when nothing left to drop surfaces Google's message", async () => {
		fake.respondNext(500, googleError(500, "INTERNAL", "boom"));
		fake.respondNext(400, googleError(400, "INVALID_ARGUMENT", "Unsupported MIME type: audio/x-foo"));
		const e = await failure(
			gemini(fake.key, DEFAULT_MODEL, { language: () => null }).transcribe(audio, "audio/webm", [], opts()),
		);
		expect(e.message).toBe("Gemini couldn't transcribe the recording: Unsupported MIME type: audio/x-foo");
	});
});
