// The names and terms sent with a take: the terms note first (src/termsnote.ts),
// then the open note's title and its headings. One-pass Gemini Flash reads every
// term with allTerms() (no cap); the verbatim fallback transcriber uses
// buildTerms() / capVocabulary(), which caps at 100 terms, 80 characters each
// and 6,000 encoded bytes (the caps live in src/gemini-request.ts).

import { MAX_ENCODED_BYTES, MAX_TERMS, MAX_TERM_CHARS, capVocabulary, encodeTerms } from "./gemini-request";

export { MAX_ENCODED_BYTES, MAX_TERMS, MAX_TERM_CHARS, capVocabulary, encodeTerms };

export function buildTerms(userTerms: string[], title: string | null, headings: string[]): string[] {
	return capVocabulary([...userTerms, ...(title ? [title] : []), ...headings]);
}

/**
 * Every line of the terms note, then the open note's title and headings, each
 * once regardless of case (first spelling winning). No cap: one-pass Flash
 * reads the whole list in its system instruction.
 */
export function allTerms(userTerms: string[], title: string | null, headings: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of [...userTerms, ...(title ? [title] : []), ...headings]) {
		const term = raw.trim();
		const key = term.toLocaleLowerCase();
		if (!term || seen.has(key)) continue;
		seen.add(key);
		out.push(term);
	}
	return out;
}
