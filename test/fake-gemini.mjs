// A fake of Gemini's Interactions API, POST /v1beta/interactions, as far as
// the plugin uses it (docs/gemini-request.md): it checks the key the way
// Google does (400 INVALID_ARGUMENT "API key not valid"), checks both audio
// body shapes — one-pass Flash (system_instruction, store: false, default
// thinking) and the verbatim fallback transcriber (mode: "verbatim", optional
// custom_vocabulary and language_codes) — and answers with a completed
// interaction whose model_output text describes the request it got. It also
// serves GET /v1beta/models/{model} for Check key: the record for a model it
// knows, 404 NOT_FOUND for any other. The tests start it in-process.
//
// The key is a fixture and obviously fake: FAKE_GEMINI_KEY below.

import { createServer } from "node:http";

export const FAKE_GEMINI_KEY = "fake-gemini-key-not-a-secret";
export const PATH = "/v1beta/interactions";
export const MODELS_PATH = "/v1beta/models";
export const KNOWN_MODELS = ["gemini-3.8-flash", "gemini-3.5-transcribe"];
export const MIME_TYPES = [
	"audio/wav", "audio/mp3", "audio/aiff", "audio/aac", "audio/ogg", "audio/flac", "audio/mpeg",
	"audio/m4a", "audio/l16", "audio/opus", "audio/alaw", "audio/mulaw", "audio/webm",
];

const BCP47_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?$/;
const googleError = (code, status, message) => ({ error: { code, message, status } });

function invalidAudio(body) {
	if (!body || typeof body !== "object") return "Invalid JSON payload.";
	if (typeof body.model !== "string" || !body.model) return "model is required.";
	const audio = body.input?.[0];
	if (!Array.isArray(body.input) || body.input.length !== 1 || audio?.type !== "audio") return "input must be one audio item.";
	if (!MIME_TYPES.includes(audio.mime_type)) return `Unsupported MIME type: ${audio.mime_type}`;
	if (typeof audio.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(audio.data)) return "data must be base64.";
	return null;
}

/** Why a one-pass Flash body isn't one the plugin should send, or null when it is. */
function invalidOnePass(body) {
	const base = invalidAudio(body);
	if (base) return base;
	if (typeof body.system_instruction !== "string" || !body.system_instruction) return "system_instruction must be a string.";
	if (body.store !== false) return "store must be false.";
	if (body.generation_config !== undefined) return "generation_config must be omitted for default thinking.";
	return null;
}

/** Why a verbatim fallback body isn't one the plugin should send, or null when it is. */
function invalidFallback(body) {
	const base = invalidAudio(body);
	if (base) return base;
	const tc = body.generation_config?.transcription_config;
	if (!tc || tc.mode !== "verbatim") return "transcription_config.mode must be verbatim.";
	if ("custom_vocabulary" in tc) {
		const v = tc.custom_vocabulary;
		if (!Array.isArray(v) || !v.length || v.some((t) => typeof t !== "string")) return "custom_vocabulary must be a non-empty list of strings.";
		if (v.length > 1000) return "custom_vocabulary has more than 1000 terms.";
	}
	if ("language_codes" in tc) {
		const l = tc.language_codes;
		if (!Array.isArray(l) || !l.length || l.some((c) => typeof c !== "string" || !BCP47_RE.test(c))) {
			return "language_codes must be a non-empty list of BCP-47 tags.";
		}
	}
	return null;
}

/** A completed interaction whose model output is this text, as Google shapes it. */
export function completed(model, userSteps, text) {
	return {
		id: "v1_fake",
		object: "interaction",
		model,
		status: "completed",
		steps: [...userSteps, { type: "model_output", content: [{ type: "text", text }] }],
	};
}

/**
 * @param {{ key?: string, port?: number, host?: string }} [opts]
 */
export async function startFakeGemini(opts = {}) {
	const key = opts.key ?? FAKE_GEMINI_KEY;
	const requests = [];
	const scripted = [];
	const state = { rejectVocabulary: false, rejectLanguage: false };

	const server = createServer((req, res) => {
		const chunks = [];
		req.on("data", (c) => chunks.push(c));
		req.on("end", () => {
			const raw = Buffer.concat(chunks).toString("utf8");
			let json = null;
			try {
				json = JSON.parse(raw);
			} catch {
				json = null;
			}
			requests.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, json });

			const send = (status, payload, delayMs = 0) =>
				setTimeout(() => {
					if (res.destroyed) return;
					res.writeHead(status, { "Content-Type": "application/json" });
					res.end(typeof payload === "string" ? payload : JSON.stringify(payload));
				}, delayMs);

			const modelGet = req.method === "GET" && (req.url ?? "").startsWith(MODELS_PATH + "/");
			if (!modelGet && (req.method !== "POST" || req.url !== PATH)) return send(404, googleError(404, "NOT_FOUND", "Not found."));
			if (req.headers["x-goog-api-key"] !== key) {
				return send(400, googleError(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key."));
			}
			if (modelGet) {
				const name = decodeURIComponent((req.url ?? "").slice(MODELS_PATH.length + 1));
				const next = scripted.shift();
				if (next) return send(next.status, next.body, next.delayMs);
				if (!KNOWN_MODELS.includes(name)) {
					return send(404, googleError(404, "NOT_FOUND", `models/${name} is not found for API version v1beta.`));
				}
				return send(200, { name: `models/${name}`, baseModelId: name, version: "001", displayName: "Fake model" });
			}
			const next = scripted.shift();
			if (next) return send(next.status, next.body, next.delayMs);

			const isFallback = Boolean(json && json.generation_config?.transcription_config);
			const why = isFallback ? invalidFallback(json) : invalidOnePass(json);
			if (why) return send(400, googleError(400, "INVALID_ARGUMENT", why));
			if (!KNOWN_MODELS.includes(json.model)) {
				return send(404, googleError(404, "NOT_FOUND", `models/${json.model} is not found for API version v1beta.`));
			}
			if (isFallback) {
				const tc = json.generation_config.transcription_config;
				if (state.rejectVocabulary && tc.custom_vocabulary) {
					return send(400, googleError(400, "INVALID_ARGUMENT", "custom_vocabulary is not supported for this request."));
				}
				if (state.rejectLanguage && tc.language_codes) {
					return send(400, googleError(400, "INVALID_ARGUMENT", "language_codes is not supported for this request."));
				}
			}
			const audio = json.input[0];
			const bytes = Buffer.from(audio.data, "base64").length;
			const label = isFallback ? "Fake verbatim transcript" : "Fake transcript";
			send(
				200,
				completed(json.model, [{ type: "user_input", content: [{ type: "audio", mime_type: audio.mime_type }] }], `${label} of ${bytes} bytes of ${audio.mime_type}.`),
			);
		});
	});

	await new Promise((resolve) => server.listen(opts.port ?? 0, opts.host ?? "127.0.0.1", () => resolve(undefined)));
	const address = server.address();
	return {
		url: `http://${address.address}:${address.port}${PATH}`,
		key,
		requests,
		/** When true, any fallback request with custom_vocabulary is refused with a 400 naming it. */
		set rejectVocabulary(v) {
			state.rejectVocabulary = v;
		},
		/** When true, any fallback request with language_codes is refused with a 400 naming it. */
		set rejectLanguage(v) {
			state.rejectLanguage = v;
		},
		/** The next request gets this answer instead, after the key check. */
		respondNext(status, body, delayMs = 0) {
			scripted.push({ status, body, delayMs });
		},
		close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve(undefined)); }),
	};
}
