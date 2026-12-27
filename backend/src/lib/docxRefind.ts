// Finds LiTT's pending changes again in a Word file that another program saved.
// Such a program may give every tracked mark a new `w:id`, so each change is
// looked for by what it is: the kind of mark, its author and its exact words.
// What that is comes from the file that was current until now, where the
// recorded numbers still hold. Where only the order in the document could tell
// two alike apart, it does so only for marks made at the same moment. A change is answered with the numbers its marks
// have in the new file, or as closed: it never gets the number of a mark that is
// not its own. Reads only, and runs in the parser process (the `docxEdit` op).

import type { PendingMarks, Refound, RefindClosedReason } from "./docxEditInput";
import {
    bodyOf,
    createParser,
    elAttrs,
    elChildren,
    elName,
    paragraphMarks,
    partsOf,
    rowMarks,
    TEXT_KEY,
    type XNode,
} from "./docxTrackedChanges";
import { isAllocationFailure } from "./extraction/limits";

type Kind = "w:ins" | "w:del";

/** A paragraph as it reads with every change applied, and with everything it holds, marked or not. */
type Paragraph = { text: string; all: string };

/** One `w:ins` or `w:del` around content, and where it sits in the text of its paragraphs. */
type Piece = {
    node: XNode;
    kind: Kind;
    id: string;
    author: string;
    date: string;
    text: string;
    from: Paragraph | null;
    to: Paragraph | null;
    start: number;
    end: number;
    /** How much unmarked content the file has before it and up to its end. */
    plainBefore: number;
    plainAfter: number;
};

/**
 * A tracked mark as LiTT decides it: the text under one number (in one piece or several), or the
 * mark of a whole paragraph or table row, whose words are the marked text of its kind and author.
 */
type Mark = {
    level: "text" | "paragraph" | "row";
    kind: Kind;
    id: string;
    author: string;
    /** When it was made, as the file says it: another program may round it, so it never tells which mark is which. */
    date: string;
    words: string;
    /** The text on each side: in its paragraph, or the paragraph or row before and after a whole one. */
    context: () => [before: string, after: string];
    /** The `w:ins` / `w:del` elements that are this mark's. */
    elements: { node: XNode; id: string }[];
    /** Of a text mark: the text of each of its pieces. */
    pieces?: string[];
    /** Of a whole paragraph or row: all it reads, marked or not, and the text marks of its words. */
    shown?: string;
    inside?: Mark[];
};

type FileMarks = {
    marks: Mark[];
    pieces: Piece[];
    /** How many `w:ins` / `w:del` elements of the body carry each number. */
    numbered: Map<string, number>;
    textMark: (piece: Piece) => Mark;
};

/** The most text kept on each side of a mark. */
const CONTEXT_CHARS = 500;
const before = (text: string, at: number) => text.slice(Math.max(0, at - CONTEXT_CHARS), at);
const after = (text: string, at: number) => text.slice(at, at + CONTEXT_CHARS);

/** What content of a run that is not text reads as, so that words with it and without it differ. */
const RUN_CONTENT: Record<string, string> = {
    "w:tab": "\t",
    "w:br": "\n",
    "w:cr": "\n",
    "w:noBreakHyphen": "\u2011",
    "w:softHyphen": "\u00ad",
    "w:drawing": "\ufffc",
    "w:pict": "\ufffc",
    "w:object": "\ufffc",
    "w:footnoteReference": "\ufffc",
    "w:endnoteReference": "\ufffc",
};

const attr = (node: XNode, name: string): string => String(elAttrs(node)[`@_${name}`] ?? "");
const textOf = (node: XNode): string => elChildren(node).map((child) => String((child as Record<string, unknown>)[TEXT_KEY] ?? "")).join("");
const kindOf = (name: string | null): Kind | null => (name === "w:ins" || name === "w:del" ? name : null);
const keyOf = (mark: Mark): string => JSON.stringify([mark.level, mark.kind, mark.author, mark.words]);

type Body = NonNullable<ReturnType<typeof bodyOf>>;

const parseBody = (xml: string): Body | null => bodyOf(createParser().parse(xml) as XNode[]);

/** The tracked marks of a body. */
function readMarks(body: Body): FileMarks {
    const pieces: Piece[] = [];
    const numbered = new Map<string, number>();
    const paragraphs: Paragraph[] = [];
    const rows: { text: string }[] = [];
    const wholes: Mark[] = [];
    const textMarks = new Map<string, Mark>();
    let plain = 0;

    const count = (node: XNode) => {
        const id = attr(node, "w:id");
        numbered.set(id, (numbered.get(id) ?? 0) + 1);
    };
    /** Paragraph and row properties: their marks are read as whole ones; any other is only counted. */
    const countAll = (node: XNode) => {
        const name = elName(node);
        if (!name || name.endsWith("Change")) return;
        if (kindOf(name)) count(node);
        elChildren(node).forEach(countAll);
    };

    type Under = { ins: Piece | null; del: Piece | null; movedAway: boolean; paragraph: Paragraph | null };
    const write = (text: string, under: Under) => {
        const { paragraph } = under;
        if (!paragraph) return;
        const marked = [under.ins, under.del].filter((piece): piece is Piece => !!piece);
        for (const piece of marked) {
            if (!piece.from) {
                piece.from = paragraph;
                piece.start = paragraph.text.length;
            }
            piece.text += text;
        }
        paragraph.all += text;
        if (!under.del && !under.movedAway) paragraph.text += text;
        for (const piece of marked) {
            piece.to = paragraph;
            piece.end = paragraph.text.length;
        }
        if (!marked.length) plain++;
    };

    const textMark = (piece: Piece): Mark => textMarks.get(JSON.stringify([piece.kind, piece.id, piece.author]))!;

    /** The mark of a whole paragraph or row over the pieces `inner`, its words cell by cell for a row. */
    const whole = (level: "paragraph" | "row", node: XNode, inner: Piece[][], shown: string[], beside: () => [string, string]) => {
        for (const { kind, id, owner, index } of level === "paragraph" ? paragraphMarks(node) : rowMarks(node)) {
            const marker = owner[index];
            const author = attr(marker, "w:author");
            const own = inner.map((cell) => cell.filter((piece) => piece.kind === kind && piece.author === author));
            wholes.push({
                level,
                kind,
                id,
                author,
                date: attr(marker, "w:date"),
                words: JSON.stringify(own.map((cell) => cell.map((piece) => piece.text).join(""))),
                context: beside,
                elements: [{ node: marker, id }, ...own.flat()],
                shown: JSON.stringify(shown),
                // Read once every text mark is built.
                get inside() {
                    return [...new Set(own.flat().map(textMark))];
                },
            });
        }
    };

    const walk = (node: XNode, under: Under) => {
        const name = elName(node);
        // mc:Fallback repeats what mc:Choice holds; a «…Change» element keeps properties as they were.
        if (!name || name === "mc:Fallback" || name.endsWith("Change")) return;
        if (name === "w:pPr" || name === "w:trPr") return countAll(node);
        const kind = kindOf(name);
        if (kind) {
            count(node);
            const piece: Piece = {
                node,
                kind,
                id: attr(node, "w:id"),
                author: attr(node, "w:author"),
                date: attr(node, "w:date"),
                text: "",
                from: under.paragraph,
                to: under.paragraph,
                start: under.paragraph?.text.length ?? 0,
                end: under.paragraph?.text.length ?? 0,
                plainBefore: plain,
                plainAfter: plain,
            };
            pieces.push(piece);
            const inner: Under = kind === "w:ins" ? { ...under, ins: piece } : { ...under, del: piece };
            for (const child of elChildren(node)) walk(child, inner);
            piece.plainAfter = plain;
            return;
        }
        if (name === "w:t" || name === "w:delText") return write(textOf(node), under);
        if (name in RUN_CONTENT) write(RUN_CONTENT[name], under);
        else if (name === "w:sym") write(`\ufffc${attr(node, "w:char")}`, under);

        if (name === "w:p") {
            const at = paragraphs.length;
            const paragraph: Paragraph = { text: "", all: "" };
            paragraphs.push(paragraph);
            const first = pieces.length;
            for (const child of elChildren(node)) walk(child, { ...under, paragraph });
            whole("paragraph", node, [pieces.slice(first)], [paragraph.all], () => [
                before(paragraphs[at - 1]?.text ?? "", paragraphs[at - 1]?.text.length ?? 0),
                after(paragraphs[at + 1]?.text ?? "", 0),
            ]);
            return;
        }
        if (name === "w:tr") {
            const at = rows.length;
            const row = { text: "" };
            rows.push(row);
            const cells: Piece[][] = [];
            const shown: string[] = [];
            const read: string[] = [];
            const cellNodes = new Set(partsOf(node, "w:tc"));
            const inRow = (child: XNode) => {
                if (!cellNodes.has(child)) {
                    // Row properties, and whatever wraps cells: walked until a cell is reached.
                    if (elName(child) === "w:trPr") return countAll(child);
                    if (kindOf(elName(child))) return walk(child, under);
                    return elChildren(child).forEach(inRow);
                }
                const firstPiece = pieces.length;
                const firstParagraph = paragraphs.length;
                walk(child, under);
                cells.push(pieces.slice(firstPiece));
                const own = paragraphs.slice(firstParagraph);
                shown.push(own.map((p) => p.all).join(""));
                read.push(own.map((p) => p.text).join(""));
            };
            elChildren(node).forEach(inRow);
            row.text = JSON.stringify(read);
            whole("row", node, cells, shown, () => [
                before(rows[at - 1]?.text ?? "", rows[at - 1]?.text.length ?? 0),
                after(rows[at + 1]?.text ?? "", 0),
            ]);
            return;
        }
        const movedAway = under.movedAway || name === "w:moveFrom";
        for (const child of elChildren(node)) walk(child, movedAway === under.movedAway ? under : { ...under, movedAway });
    };
    for (const child of body.children) walk(child, { ins: null, del: null, movedAway: false, paragraph: null });

    // The pieces that share kind, number and author are one mark.
    const grouped = new Map<string, Piece[]>();
    for (const piece of pieces) {
        const key = JSON.stringify([piece.kind, piece.id, piece.author]);
        const list = grouped.get(key);
        if (list) list.push(piece);
        else grouped.set(key, [piece]);
    }
    for (const [key, list] of grouped) {
        const first = list[0];
        const last = list[list.length - 1];
        textMarks.set(key, {
            level: "text",
            kind: first.kind,
            id: first.id,
            author: first.author,
            date: first.date,
            words: list.map((piece) => piece.text).join(""),
            context: () => [before(first.from?.text ?? "", first.start), after(last.to?.text ?? "", last.end)],
            elements: list,
            pieces: list.map((piece) => piece.text),
        });
    }
    return { marks: [...textMarks.values(), ...wholes], pieces, numbered, textMark };
}

/**
 * The groups of pieces of the new file that hold the words of a text mark under more than one number.
 * They are pieces of its kind and author in one stretch of a paragraph with nothing unmarked between
 * them: following one another, or, for a mark that was already in pieces (a later change typed inside
 * it), its own pieces in order with others between them.
 */
function splitRuns(pieces: Piece[]): (mark: Mark) => Piece[][] {
    const chains = new Map<string, Piece[][]>();
    for (const piece of pieces) {
        const key = JSON.stringify([piece.kind, piece.author]);
        const list = chains.get(key) ?? [];
        chains.set(key, list);
        const chain = list[list.length - 1];
        const last = chain?.[chain.length - 1];
        if (last && last.to === piece.from && last.plainAfter === piece.plainBefore) chain.push(piece);
        else list.push([piece]);
    }
    const joined = new Map(
        [...chains].map(([key, list]) => [
            key,
            list
                .filter((chain) => chain.length > 1)
                .map((chain) => {
                    let text = "";
                    const starts = new Map<number, number>();
                    const ends = new Map<number, number>();
                    chain.forEach((piece, index) => {
                        if (!starts.has(text.length)) starts.set(text.length, index);
                        text += piece.text;
                        ends.set(text.length, index);
                    });
                    return { chain, text, starts, ends };
                }),
        ]),
    );
    /** The pieces of `chain` that are these, in order, from the one at `from`; null when they are not all there. */
    const inOrder = (chain: Piece[], from: number, texts: string[]): Piece[] | null => {
        const own: Piece[] = [];
        for (let at = from; at < chain.length && own.length < texts.length; at++)
            if (chain[at].text === texts[own.length]) own.push(chain[at]);
            else if (!own.length) return null;
        return own.length === texts.length ? own : null;
    };
    return (mark) => {
        const runs: Piece[][] = [];
        if (mark.level !== "text" || !mark.words) return runs;
        const keep = (run: Piece[] | null) => {
            if (run?.some((piece) => piece.id !== run[0].id)) runs.push(run);
        };
        for (const { chain, text, starts, ends } of joined.get(JSON.stringify([mark.kind, mark.author])) ?? []) {
            for (let at = text.indexOf(mark.words); at >= 0; at = text.indexOf(mark.words, at + 1)) {
                const from = starts.get(at);
                const to = ends.get(at + mark.words.length);
                if (from !== undefined && to !== undefined) keep(chain.slice(from, to + 1));
            }
            const texts = mark.pieces ?? [];
            if (texts.length > 1) chain.forEach((_piece, from) => keep(inOrder(chain, from, texts)));
        }
        return runs;
    };
}

const contextKey = (mark: Mark): string => JSON.stringify(mark.context());

function grouped<T>(list: T[], keyFor: (item: T) => string): Map<string, T[]> {
    const out = new Map<string, T[]>();
    for (const item of list) {
        const key = keyFor(item);
        const found = out.get(key);
        if (found) found.push(item);
        else out.set(key, [item]);
    }
    return out;
}

/** The length of a date down to its minute, as Word files write it: 2026-01-31T10:15. */
const TO_THE_MINUTE = 16;

/**
 * Whether two marks were made at the same moment: their dates read the same to the minute. A program
 * that saves a file may drop the seconds or their fraction.
 */
const sameMoment = (one: Mark, other: Mark): boolean =>
    one.date.length >= TO_THE_MINUTE && one.date.slice(0, TO_THE_MINUTE) === other.date.slice(0, TO_THE_MINUTE);

/**
 * Which mark of the new file each mark of one kind, author and words is. The text on both sides decides
 * where it is the same for exactly one of each. For the rest, the order in the document does when both
 * files have as many and each pair it makes was made at the same moment: a mark alike that the same
 * author made at another time is not the change's. Otherwise they cannot be told apart.
 */
function pairAlike(old: Mark[], now: Mark[], out: Map<Mark, Mark | "ambiguous">): void {
    const newByContext = grouped(now, contextKey);
    const taken = new Set<Mark>();
    for (const [context, olds] of grouped(old, contextKey)) {
        const news = newByContext.get(context);
        if (olds.length !== 1 || news?.length !== 1) continue;
        out.set(olds[0], news[0]);
        taken.add(news[0]);
    }
    const left = old.filter((mark) => !out.has(mark));
    const free = now.filter((mark) => !taken.has(mark));
    if (old.length === now.length && left.every((mark, index) => sameMoment(mark, free[index]))) left.forEach((mark, index) => out.set(mark, free[index]));
    else if (free.length) for (const mark of left) out.set(mark, "ambiguous");
}

type Side = { found: Mark } | { closed: RefindClosedReason };

/** When a change has several sides that failed differently, the reason that says the most. */
const TELLING: RefindClosedReason[] = ["not_in_previous", "split", "ambiguous"];
/** A number as a Word file writes it: the only thing of the file an answer carries. */
const WORD_NUMBER = /^-?\d{1,12}$/;

/**
 * Each pending change looked for in the new file, in the order given; null when that file has no body
 * to look in. `previousXml` and `nextXml` are the two document.xml parts.
 */
export function refindPendingChanges(previousXml: string, nextXml: string, changes: PendingMarks[]): Refound[] | null {
    let body: Body | null;
    try {
        body = parseBody(nextXml);
    } catch (error) {
        // Not being able to hold the file says nothing about the file.
        if (isAllocationFailure(error)) throw error;
        return null;
    }
    if (!body) return null;
    const next = readMarks(body);
    const previousBody = parseBody(previousXml);
    const previous = previousBody ? readMarks(previousBody).marks : [];
    const recorded = grouped(previous, (mark) => `${mark.kind} ${mark.id}`);

    /** The mark a side of a record names in the previous file: a whole one stands for the text inside it. */
    const named = (kind: Kind, id: string): Mark | RefindClosedReason => {
        const found = recorded.get(`${kind} ${id}`) ?? [];
        const wholes = found.filter((mark) => mark.level !== "text");
        const own = wholes.length ? wholes : found;
        return own.length === 1 ? own[0] : own.length ? "ambiguous" : "not_in_previous";
    };
    const sides = changes.map((change) =>
        ([["w:del", change.del], ["w:ins", change.ins]] as const)
            .filter((side): side is readonly [Kind, string] => side[1] !== null)
            .map(([kind, id]) => ({ side: kind, was: named(kind, id) })),
    );
    const wanted = sides.flat().flatMap(({ was }) => (typeof was === "string" ? [] : [was]));

    // A change whose words are now under several numbers, in the same place, keeps those pieces: no other takes one.
    const runsOf = splitRuns(next.pieces);
    const alike = grouped(next.marks, keyOf);
    const split = new Set<Mark>();
    const reserved = new Set<Mark>();
    for (const was of wanted) {
        const runs = runsOf(was);
        if (!runs.length) continue;
        const context = contextKey(was);
        if (alike.get(keyOf(was))?.some((mark) => contextKey(mark) === context)) continue;
        for (const run of runs) {
            const last = run[run.length - 1];
            if (JSON.stringify([before(run[0].from?.text ?? "", run[0].start), after(last.to?.text ?? "", last.end)]) !== context) continue;
            split.add(was);
            for (const piece of run) reserved.add(next.textMark(piece));
        }
    }

    const paired = new Map<Mark, Mark | "ambiguous">();
    const previousAlike = grouped(previous.filter((mark) => !split.has(mark)), keyOf);
    for (const key of new Set([...wanted, ...wanted.flatMap((mark) => mark.inside ?? [])].map(keyOf)))
        pairAlike(previousAlike.get(key) ?? [], (alike.get(key) ?? []).filter((mark) => !reserved.has(mark)), paired);
    const partners = new Set(paired.values());

    /** Whether part of a whole paragraph or row is still marked: its text without its mark, or the reverse. */
    const inPart = (was: Mark): boolean =>
        !!was.inside?.some((mark) => typeof paired.get(mark) === "object") ||
        next.marks.some(
            (mark) =>
                was.level !== "text" &&
                mark.level === was.level &&
                mark.kind === was.kind &&
                mark.author === was.author &&
                !partners.has(mark) &&
                (mark.shown === was.words || contextKey(mark) === contextKey(was)),
        );
    const lookFor = (was: Mark | RefindClosedReason): Side => {
        if (typeof was === "string") return { closed: was };
        if (split.has(was)) return { closed: "split" };
        const is = paired.get(was);
        if (is === "ambiguous") return { closed: "ambiguous" };
        if (is) return WORD_NUMBER.test(is.id) ? { found: is } : { closed: "ambiguous" };
        if (inPart(was)) return { closed: "partial" };
        return { closed: runsOf(was).length ? "split" : "gone" };
    };

    const answers = sides.map((own) => own.map(({ side, was }) => ({ side, ...lookFor(was) })));
    const claims = new Map<Mark, number>();
    for (const answer of answers)
        for (const mark of new Set(answer.flatMap((side) => ("found" in side ? [side.found] : []))))
            claims.set(mark, (claims.get(mark) ?? 0) + 1);

    /**
     * Whether deciding these marks by their numbers reaches them and nothing else: no other change has
     * one of them, and no other `w:ins` or `w:del` of the file carries one of their numbers.
     */
    const onlyTheirs = (marks: Mark[]): boolean => {
        const own = new Map(marks.flatMap((mark) => mark.elements.map(({ node, id }) => [node, id] as const)));
        const carried = [...own.values()];
        return marks.every((mark) => claims.get(mark) === 1 && next.numbered.get(mark.id) === carried.filter((id) => id === mark.id).length);
    };

    return answers.map((answer): Refound => {
        const found = answer.flatMap((side) => ("found" in side ? [side] : []));
        const closed = answer.flatMap((side) => ("closed" in side ? [side.closed] : []));
        if (closed.length || !found.length) {
            const telling = TELLING.find((reason) => closed.includes(reason));
            return { found: false, reason: telling ?? (found.length || closed.includes("partial") ? "partial" : closed.length ? "gone" : "not_in_previous") };
        }
        if (!onlyTheirs(found.map((side) => side.found))) return { found: false, reason: "ambiguous" };
        const id = (kind: Kind) => found.find((side) => side.side === kind)?.found.id ?? null;
        return { found: true, del: id("w:del"), ins: id("w:ins") };
    });
}
