// What a notification says of an agent's answer: whether it waits for the person, and in a few words what it says or
// asks. Read from the text alone, by its shape: no model reads it, so it costs nothing and nothing leaves the Pi for it.

export type Digest = {
	/** The answer ends asking something of the person. */
	readonly needs: boolean;
	readonly text: string;
};

/** What a notification shows once opened. */
const TEXT_MAX = 280;
/** A first sentence shorter than this ("¡Listo!", "Sí.") says too little alone. */
const OPENER_MAX = 28;
/** Where a question waits for an answer: among the last blocks; before them it is the answer's own rhetoric. */
const LAST_BLOCKS = 4;

/** Ways of asking without a question mark, at a sentence's start. */
const ASKS =
	/^(?:(?:y|and|cuando [^,]{2,60},|once [^,]{2,60},|when [^,]{2,60},)\s+)?(?:necesito que|necesito tu|te necesito|decime|dime|avis[aá]me|confirm[aá](?:me|lo|la)?\b|confírm|aprob[aá](?:lo|la)?\b|eleg[ií](?:\b|me)|elige\b|mand[aá]me|env[ií]ame|pas[aá]me|contame|cuéntame|contest[aá]me|respond[eé]me|let me know|tell me|please (?:confirm|choose|approve|review|send|tell|reply)|i need (?:you|your)|waiting for your|reply with|choose (?:one|between))/i;

/** An opening that is itself a request: what the work waits for. */
const NEEDS = /\bnecesito (?:que\b|tu\b|tus\b)|\bi need you(?:r)?\b|\bneeds your (?:approval|answer|decision)\b/i;

type Block = { readonly heading: boolean; readonly text: string };

/** `markdown` as plain blocks, without what a notification can't show: code, tables, pictures, rules. */
function blocksOf(markdown: string): Block[] {
	const prose = markdown.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[`~]*[ \t]*$|$(?![\s\S]))/gm, "\n\n");
	const blocks: Block[] = [];
	let open: string[] = [];
	const close = () => {
		if (open.length > 0) blocks.push({ heading: false, text: open.join(" ") });
		open = [];
	};
	for (const raw of prose.split("\n")) {
		const line = raw.trim();
		if (line === "" || /^\|/.test(line) || /^(?:[-*_]\s*){3,}$/.test(line)) {
			close();
			continue;
		}
		const heading = /^#{1,6}\s+(.*)$/.exec(line)?.[1] ?? /^\*\*([^*]+)\*\*:?$/.exec(line)?.[1];
		if (heading !== undefined) {
			close();
			// A bold line that ends as a sentence is one.
			const isSentence = !line.startsWith("#") && /[.!?]$/.test(heading);
			blocks.push({ heading: !isSentence, text: plain(heading) });
			continue;
		}
		if (/^(?:[-*+]|\d+[.)])\s+/.test(line)) close();
		open.push(plain(line.replace(/^(?:>\s*)+/, "").replace(/^(?:[-*+]|\d+[.)])\s+/, "")));
	}
	close();
	return blocks.filter(({ text }) => /[\p{L}\p{N}]/u.test(text));
}

/** A line without Markdown's marks. */
function plain(line: string): string {
	return line
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/<(https?:[^>]+)>/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/(\*\*|__)(.+?)\1/g, "$2")
		.replace(/(^|[\s(¿¡"«])[*_]([^*_\s][^*_]*)[*_](?=$|[\s.,;:!?)»"])/g, "$1$2")
		.replace(/\s+/g, " ")
		.trim();
}

/** An opening that leads to a list, which stays out, ends as a sentence. */
const ended = (text: string): string => text.replace(/\s*:$/, ".");

/** `text`'s sentences; a dot inside a name, a number or an address ends none. */
function sentencesOf(text: string): string[] {
	return text
		.split(/(?<=[.!?…]["»”)]?)\s+(?=["«“(¿¡]?[\p{Lu}\p{N}¿¡])/u)
		.map((sentence) => sentence.trim())
		.filter((sentence) => sentence !== "");
}

/** `text` at most `max` characters long, cut between words. */
export function clip(text: string, max: number): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, max - 1);
	const space = cut.lastIndexOf(" ");
	return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.(¿¡-]+$/u, "")}…`;
}

/** What the answer opens with, past a bare "Listo.": its conclusion, as agents write first; `but` is left out. */
function openingOf(blocks: readonly Block[], but: readonly string[]): string {
	const said: string[] = [];
	for (const { heading, text } of blocks) {
		if (heading) continue;
		for (const sentence of sentencesOf(text)) {
			if (but.includes(sentence)) continue;
			said.push(sentence);
			if (said.join(" ").length > OPENER_MAX) return ended(said.join(" "));
		}
	}
	return said.join(" ") || (but.length > 0 ? "" : blocks.map(({ text }) => text).join(". "));
}

/** What the answer asks at its end: its last questions, else its last request; none: nothing. */
function requestOf(blocks: readonly Block[]): readonly string[] {
	const last = blocks.slice(-LAST_BLOCKS).filter(({ heading }) => !heading);
	const sentences = last.flatMap(({ text }) => sentencesOf(text));
	const asked = sentences.filter((sentence) => /\?["»”)]?$/.test(sentence));
	if (asked.length > 0) return asked.slice(-2);
	const request = sentences.findLast((sentence) => ASKS.test(sentence));
	return request === undefined ? [] : [request];
}

export function digestOf(markdown: string): Digest {
	const blocks = blocksOf(markdown);
	const request = requestOf(blocks);
	const opening = openingOf(blocks, request);
	if (request.length === 0) return { needs: NEEDS.test(opening), text: clip(opening, TEXT_MAX) };
	// The question first: a closed notification shows one line.
	const asks = clip(request.join(" "), TEXT_MAX - 40);
	return { needs: true, text: clip(opening === "" ? asks : `${asks}\n${opening}`, TEXT_MAX) };
}
