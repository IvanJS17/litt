import { describe, expect, it } from "vitest";
import { FENCE_SLICE_UNITS, fenced, fencedAsync, isBlank, neutralizeFence, neutralizeFenceAsync } from "./promptFence";

const NONCE = "0123456789abcdef0123456789abcdef";
// The seeded random-text cases below prove equal output, not speed: their limit is a ceiling that only
// ends a run that never finishes, and a busy machine does not reach it.
const RANDOM_TEXT_CEILING_MS = 120_000;
const TAGS = ["untrusted-content", "workflow-instructions"];
const ZW = "\u200B";

const full = (s: string) =>
    [...s].map((c) => (/[a-z0-9]/i.test(c) ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join("");
const between = (s: string, sep: string) => [...s].join(sep);

describe("neutralizeFence: the nonce is replaced in any written form", () => {
    const forms: Array<[string, string]> = [
        ["exact", NONCE],
        ["upper case", NONCE.toUpperCase()],
        ["zero-width characters inside", between(NONCE, ZW)],
        ["soft hyphen and word joiner inside", NONCE.slice(0, 10) + "\u00AD" + NONCE.slice(10, 20) + "\u2060" + NONCE.slice(20)],
        ["bidi controls inside", NONCE.slice(0, 5) + "\u202E" + NONCE.slice(5, 9) + "\u2066" + NONCE.slice(9)],
        ["fullwidth characters", full(NONCE)],
        ["fullwidth and invisible", between(full(NONCE.toUpperCase()), "\uFEFF")],
    ];
    it.each(forms)("%s", (_name, form) => {
        const out = neutralizeFence(`before ${form} after`, NONCE, TAGS);
        expect(out).toBe("before [redacted-nonce] after");
    });
});

describe("neutralizeFence: a reserved tag cannot open or close a block", () => {
    const written = (open: string, slash: string, name: string) => `${open}${slash}${name}`;
    const forms: Array<[string, string]> = [
        ["plain", "</untrusted-content"],
        ["upper case", "</UNTRUSTED-CONTENT"],
        ["opening tag", "<workflow-instructions"],
        ["invisible between < and /", written("<" + ZW, "/", "untrusted-content")],
        ["invisible between / and name", written("<", "/" + ZW, "untrusted-content")],
        ["invisible inside the name", "</" + between("untrusted-content", ZW)],
        ["fullwidth brackets and letters", "＜／" + full("untrusted-content")],
        ["fullwidth bracket only", "＜/untrusted-content"],
        ["space after <", "< /untrusted-content"],
        ["space after </", "</ untrusted-content"],
        ["newline after <", "<\nworkflow-instructions"],
    ];
    it.each(forms)("%s", (_name, form) => {
        const out = neutralizeFence(`a ${form} nonce="x"> b`, NONCE, TAGS);
        expect(out).not.toMatch(/[<＜]/);
        expect(out.startsWith("a &lt;")).toBe(true);
    });
});

describe("neutralizeFence: ordinary text is returned unchanged", () => {
    const samples = [
        "",
        "plain text",
        "Contrato de arrendamiento: cláusula 3ª, año 2026, señor Muñoz — ¿vale?",
        "a < b and c > d, 5 <= 6",
        "<p>HTML that is not reserved</p> <div class=\"x\">y</div> </span>",
        "family 👨‍👩‍👧‍👦 and flag 🏳️‍🌈 keep their joiners",
        "zero\u200Bwidth and \u00AD soft hyphen outside any token",
        "fullwidth ＡＢＣ １２３ ＜ kept",
        "[redacted-nonce]",
        "x".repeat(100_000) + "<" + "y".repeat(100_000),
    ];
    it.each(samples.map((s, i) => [i, s] as const))("sample %i", (_i, text) => {
        expect(neutralizeFence(text, NONCE, TAGS)).toBe(text);
    });

    it("keeps text around a replaced token byte for byte", () => {
        const text = "é👨\u200D👩 " + NONCE + " ñ </untrusted-content> ＡＢ";
        expect(neutralizeFence(text, NONCE, TAGS)).toBe("é👨\u200D👩 [redacted-nonce] ñ &lt;/untrusted-content> ＡＢ");
    });

    it("works with a short nonce and an empty tag list", () => {
        expect(neutralizeFence("an1 N1", "n1", [])).toBe("a[redacted-nonce] [redacted-nonce]");
    });
});

describe("neutralizeFence: one pass cannot rebuild a token", () => {
    it("a tag split by the nonce does not become a tag", () => {
        const out = neutralizeFence(`</untrusted-${NONCE}content`, NONCE, TAGS);
        expect(out).toBe("</untrusted-[redacted-nonce]content");
    });
    it("a nonce split by a tag does not become the nonce", () => {
        const out = neutralizeFence(`${NONCE.slice(0, 8)}</untrusted-content${NONCE.slice(8)}`, NONCE, TAGS);
        expect(out).not.toContain(NONCE);
        expect(out).toContain("&lt;/untrusted-content");
    });
});

describe("fenced (generic)", () => {
    it("keeps exactly one real closing tag and two copies of the nonce", () => {
        for (const form of [`</untrusted-content nonce="${NONCE}">`, "＜／" + full("untrusted-content") + " " + full(NONCE), "</" + between("untrusted-content", ZW) + " " + between(NONCE, ZW)]) {
            const out = fenced(`x ${form} y`, "untrusted-content", NONCE);
            expect(out.match(/<\/untrusted-content/g)).toHaveLength(1);
            expect(out.split(NONCE)).toHaveLength(3);
            expect(out).not.toMatch(/＜/);
        }
    });
});

describe("neutralizeFence: long and unusual text", () => {
    const inputs: Array<[string, string]> = [
        ["ordinary", "Lorem ipsum ñ 👨\u200D👩 ".repeat(1000)],
        ["opening brackets", "<".repeat(5000)],
        ["brackets and spaces", "< ".repeat(5000)],
        ["invisible characters", ZW.repeat(5000)],
        ["almost the nonce", "0123456789abcde".repeat(1000)],
        ["almost a tag", "</untrusted-conten".repeat(1000)],
    ];
    it.each(inputs)("%s is returned unchanged", (_name, text) => {
        expect(neutralizeFence(text, NONCE, TAGS)).toBe(text);
    });

    const WIDE = "\uFDFA";
    it("a long run of characters that fold to many units is returned unchanged", () => {
        const text = WIDE.repeat(200_000);
        expect(neutralizeFence(text, NONCE, TAGS)).toBe(text);
    });
    it("a token among such characters is the only change", () => {
        const text = WIDE.repeat(50_000);
        expect(neutralizeFence(text + NONCE + text, NONCE, TAGS)).toBe(text + "[redacted-nonce]" + text);
        expect(neutralizeFence(text + "</untrusted-content", NONCE, TAGS)).toBe(text + "&lt;/untrusted-content");
        expect(neutralizeFence(text + NONCE, NONCE, TAGS)).toBe(text + "[redacted-nonce]");
    });
});

// The first implementation, kept only to compare the current one with.
const REF_INVISIBLE = /^[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]$/;
const REF_CACHE = new Map<string, string>();

/** What a reader would see of `text`: compatibility forms folded, lower case, invisible characters dropped. */
function refFolded(text: string): { chars: string; from: Int32Array; to: Int32Array } {
    let cap = text.length + 64;
    let units = new Uint16Array(cap);
    let from = new Int32Array(cap);
    let to = new Int32Array(cap);
    let n = 0;
    let at = 0;
    while (at < text.length) {
        if (n + 64 > cap) {
            cap *= 2;
            const u = new Uint16Array(cap);
            const f = new Int32Array(cap);
            const t = new Int32Array(cap);
            u.set(units);
            f.set(from);
            t.set(to);
            units = u;
            from = f;
            to = t;
        }
        const code = text.charCodeAt(at);
        if (code < 0x80) {
            units[n] = code >= 65 && code <= 90 ? code + 32 : code;
            from[n] = at;
            to[n] = at + 1;
            n++;
            at++;
            continue;
        }
        const ch = String.fromCodePoint(text.codePointAt(at)!);
        const end = at + ch.length;
        if (!REF_INVISIBLE.test(ch)) {
            // A character folds to at most 18 units, so the 64 kept free above are enough.
            let out = REF_CACHE.get(ch);
            if (out === undefined) {
                out = ch.normalize("NFKC").toLowerCase();
                if (REF_CACHE.size >= 4096) REF_CACHE.clear();
                REF_CACHE.set(ch, out);
            }
            for (let k = 0; k < out.length && k < 32; k++) {
                units[n] = out.charCodeAt(k);
                from[n] = at;
                to[n] = end;
                n++;
            }
        }
        at = end;
    }
    const chars = new TextDecoder("utf-16le").decode(new Uint8Array(units.buffer, 0, n * 2));
    return { chars, from, to };
}

/**
 * `text` made safe to sit inside a fence: the nonce is replaced by
 * `[redacted-nonce]` and the `<` of every reserved tag (`<name`, `</name`) is
 * written `&lt;`, however the token is written (letter case, invisible
 * characters inside it, Unicode compatibility forms, whitespace after `<` or
 * `</`). Only the matched token changes; all other text is returned as it is.
 * One pass over the original text, so nothing it writes can complete another
 * token, and the cost is linear in the length of the text.
 */
function neutralizeFenceReference(text: string, nonce: string, reservedTags: readonly string[]): string {
    const source = String(text);
    const { chars, from, to } = refFolded(source);
    const edits: Array<[number, number, string]> = [];
    const key = refFolded(nonce).chars;
    if (key) {
        for (let at = chars.indexOf(key); at >= 0; at = chars.indexOf(key, at + key.length)) {
            edits.push([from[at], to[at + key.length - 1], "[redacted-nonce]"]);
        }
    }
    const names = reservedTags.map((name) => refFolded(name).chars).filter(Boolean);
    if (names.length) {
        const blank = /\s/;
        for (let at = chars.indexOf("<"); at >= 0; at = chars.indexOf("<", at + 1)) {
            let pos = at + 1;
            while (pos < chars.length && blank.test(chars[pos])) pos++;
            if (chars[pos] === "/") pos++;
            while (pos < chars.length && blank.test(chars[pos])) pos++;
            for (const name of names) {
                if (chars.startsWith(name, pos)) {
                    edits.push([from[at], to[at], "&lt;"]);
                    break;
                }
            }
        }
    }
    if (!edits.length) return source;
    edits.sort((a, b) => a[0] - b[0]);
    let out = "";
    let done = 0;
    for (const [start, end, replacement] of edits) {
        if (start < done) continue; // inside an earlier replacement
        out += source.slice(done, start) + replacement;
        done = end;
    }
    return out + source.slice(done);
}


describe("neutralizeFence: a reserved tag name cannot contain '<' or start with '/' or a blank", () => {
    const MESSAGE = "promptFence: a reserved tag name cannot contain '<' or start with '/' or a blank";
    const names = { "ASCII <": "a<b", "fullwidth <": "a\uFF1Cb", "small <": "a\uFE64b", "leading <": "<a" };
    for (const [label, name] of Object.entries(names)) {
        it(`throws for a name with ${label}, for plain text and for text with '<'`, () => {
            expect(() => neutralizeFence("plain letters only", NONCE, [name])).toThrow(MESSAGE);
            expect(() => neutralizeFence("<a<b <<a", NONCE, [name])).toThrow(MESSAGE);
            expect(() => neutralizeFence("plain letters only", NONCE, ["fine", name])).toThrow(MESSAGE);
            expect(() => neutralizeFence("", "", [name])).toThrow(MESSAGE);
        });
    }

    const unusable = {
        "a leading /": "/a",
        "a leading space": " a",
        "a leading newline": "\nname",
        "a leading no-break space": "\u00A0a",
        "a leading ideographic space": "\u3000a",
        "a fullwidth solidus": "\uFF0Fa",
        "an invisible character before /": "\u200B/a",
        "an invisible character before a blank": "\u200B a",
    };
    for (const [label, name] of Object.entries(unusable)) {
        it(`throws for a name with ${label}, for a provably clean text and for one that is not`, async () => {
            for (const text of ["plain letters only", "", "<a /a", NONCE]) {
                expect(() => neutralizeFence(text, NONCE, [name]), text).toThrow(MESSAGE);
                expect(() => neutralizeFence(text, NONCE, ["fine", name]), text).toThrow(MESSAGE);
                await expect(neutralizeFenceAsync(text, NONCE, [name]), text).rejects.toThrow(MESSAGE);
            }
            expect(() => fenced("texto", "tag", NONCE, [name])).not.toThrow(); // `fenced` keeps letters, digits and '-' only
        });
    }

    it("a name that merely contains '/' or a blank after its first character is allowed", () => {
        expect(() => neutralizeFence("plain", NONCE, ["a/b", "a b", "a\u00A0b"])).not.toThrow();
    });

    it("counts the code points whose fold starts with '/' or a blank, over the whole code space", () => {
        const found: number[] = [];
        for (let cp = 0; cp < 0x110000; cp++) {
            const fold = String.fromCodePoint(cp).normalize("NFKC").toLowerCase();
            const invisible = fold.length > 0 && cp >= 0x80 && /^[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]$/.test(String.fromCodePoint(cp));
            if (!invisible && /^[/\s]/.test(fold)) found.push(cp);
        }
        expect(found).toHaveLength(76);
        for (const cp of found) {
            expect(() => neutralizeFence("plain", NONCE, [String.fromCodePoint(cp) + "a"]), cp.toString(16)).toThrow(MESSAGE);
        }
    });

    it("does not throw for the name lists the callers pass", () => {
        const lists = [
            ["untrusted-content", "workflow-instructions", "user-instructions", "app-message"],
            ["respuestas", "adjunto", "correcciones"],
            TAGS,
            [],
        ];
        for (const list of lists) {
            expect(() => neutralizeFence("texto ordinario", NONCE, list)).not.toThrow();
            expect(() => neutralizeFence("<app-message", NONCE, list)).not.toThrow();
        }
        expect(() => fenced("texto", "gym-practice", NONCE, ["gym-practice", "gym-topic"])).not.toThrow();
    });
});

describe("neutralizeFence: same output as the reference implementation", () => {
    const ALPHABET = [
        ..."0123456789abcdefABCDEF".split(""),
        "<", "/", " ", "\n", "\t", "x", "é", "ñ", "Σ", "ς", "İ", "K", "ß",
        "untrusted-content", "workflow-instructions", "</untrusted-", "content", "-", ">",
        "\u200B", "\u200D", "\u00AD", "\u2060", "\uFEFF", "\u202E", "\u2066",
        "＜", "／", "０", "ａ", "Ａ", "ｕ", "ｎ", "…", "™", "½", "º", "ª",
        "👨", "\uD83D", "\uDC68", "\uD83D\uDC68", NONCE.slice(0, 7), NONCE.slice(7, 20), NONCE.toUpperCase(),
    ];
    let seed = 12345;
    const next = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed;
    };
    it("matches on 2,000 random strings, with the nonce of the tests and a short one", async () => {
        for (let i = 0; i < 2000; i++) {
            let text = "";
            const length = next() % 40;
            for (let k = 0; k < length; k++) text += ALPHABET[next() % ALPHABET.length];
            for (const nonce of [NONCE, "n1"]) {
                for (const tags of [TAGS, [], ["untrusted-content"]]) {
                    expect(neutralizeFence(text, nonce, tags), JSON.stringify(text)).toBe(neutralizeFenceReference(text, nonce, tags));
                    expect(await neutralizeFenceAsync(text, nonce, tags, 3), JSON.stringify(text)).toBe(neutralizeFenceReference(text, nonce, tags));
                }
            }
        }
    }, RANDOM_TEXT_CEILING_MS);

    it("matches on random text made only of characters that fold to themselves", async () => {
        const plain = ["a", "F", "0", "9", "<", "/", " ", "é", "Ñ", "«", "“", "–", "x", NONCE.slice(0, 16), NONCE.slice(16).toUpperCase(), NONCE, NONCE.toUpperCase(), "</untrusted-content", "abcdef0123456789"];
        for (let i = 0; i < 1500; i++) {
            let text = "";
            const length = next() % 12;
            for (let k = 0; k < length; k++) text += plain[next() % plain.length];
            for (const nonce of [NONCE, NONCE.slice(0, 16), "n1"]) {
                expect(neutralizeFence(text, nonce, TAGS), JSON.stringify(text)).toBe(neutralizeFenceReference(text, nonce, TAGS));
                expect(await neutralizeFenceAsync(text, nonce, TAGS, 5), JSON.stringify(text)).toBe(neutralizeFenceReference(text, nonce, TAGS));
            }
        }
    }, RANDOM_TEXT_CEILING_MS);

    it("finds a hex run of any length and case wherever it starts", () => {
        for (let start = 0; start < 40; start++) {
            for (const nonce of [NONCE, NONCE.slice(0, 16)]) {
                for (const written of [nonce, nonce.toUpperCase()]) {
                    const text = "ñ".repeat(start) + written + "ñ".repeat(40 - start);
                    expect(neutralizeFence(text, nonce, TAGS)).toBe("ñ".repeat(start) + "[redacted-nonce]" + "ñ".repeat(40 - start));
                }
            }
        }
        const near = NONCE.slice(0, 31);
        expect(neutralizeFence("x" + near + "x" + near, NONCE, TAGS)).toBe("x" + near + "x" + near);
    });

    it("writes whitespace the way a regular expression does, for every unit of the BMP", () => {
        for (let code = 0; code < 0x10000; code++) {
            expect(isBlank(code), code.toString(16)).toBe(/\s/.test(String.fromCharCode(code)));
        }
    });

    it("matches when the nonce itself holds a tag opening and overlaps a tag", () => {
        const texts = [
            "x</untrusted-content y", "<untrusted-content", "a<untrusted-contentb</untrusted-content", "＜untrusted-content", "<< untrusted-content",
            "ab</u</untrusted-content", "x< /untrusted-content",
        ];
        for (const nonce of ["</untrusted", "<untrusted-content", "x</u", "a<", "<", "/untrusted-content"]) {
            for (const text of texts) {
                expect(neutralizeFence(text, nonce, TAGS), `${nonce} ${text}`).toBe(neutralizeFenceReference(text, nonce, TAGS));
            }
        }
    });

    it("matches on random text with characters that fold to many units, around and inside tokens", async () => {
        const wide = ["\uFDFA", "\uFDFB", "\u33AF", "\u3250", "\u321D", "\u2474", "㏈", "™", "a", "d", "b", "p", "t", "e", "(", "1", ")", "<", "/", " ", "u", "ntrusted-content", "\u200B", "x"];
        for (let i = 0; i < 2500; i++) {
            let text = "";
            const length = next() % 30;
            for (let k = 0; k < length; k++) text += wide[next() % wide.length];
            for (const nonce of ["db", "pte", "te", "(1", "tm", "rad", "<u", "ab", "\u321D", "오전", "\uFDFA"]) {
                for (const tags of [TAGS, ["untrusted-content", "u"], ["pte"], ["오전"], ["u", "\u3250x"]]) {
                    expect(neutralizeFence(text, nonce, tags), `${JSON.stringify(text)} ${nonce}`).toBe(neutralizeFenceReference(text, nonce, tags));
                    if (i % 5 === 0) expect(await neutralizeFenceAsync(text, nonce, tags, 4), `${JSON.stringify(text)} ${nonce}`).toBe(neutralizeFenceReference(text, nonce, tags));
                }
            }
        }
    }, RANDOM_TEXT_CEILING_MS);

    it("finds a nonce whose beginning repeats inside it, as the reference does", () => {
        const letters = ["a", "b", "c", "A", "\u200B", "ａ", "<"];
        for (let i = 0; i < 3000; i++) {
            let text = "";
            const length = next() % 16;
            for (let k = 0; k < length; k++) text += letters[next() % letters.length];
            for (const nonce of ["aab", "abab", "aaa", "abcab", "aa", "a"]) {
                expect(neutralizeFence(text, nonce, TAGS), `${JSON.stringify(text)} ${nonce}`).toBe(neutralizeFenceReference(text, nonce, TAGS));
            }
        }
        expect(neutralizeFence("aaab", "aab", [])).toBe("a[redacted-nonce]");
        expect(neutralizeFence("aaaa", "aa", [])).toBe("[redacted-nonce][redacted-nonce]");
    }, RANDOM_TEXT_CEILING_MS);

    it("does not treat a second slash after the opening bracket as part of a tag", () => {
        for (const text of ["<//untrusted-content", "</ /untrusted-content", "< / /workflow-instructions", "<//", "</"]) {
            expect(neutralizeFence(text, NONCE, TAGS), text).toBe(text);
            expect(neutralizeFence(text, NONCE, TAGS)).toBe(neutralizeFenceReference(text, NONCE, TAGS));
        }
        expect(neutralizeFence("< / untrusted-content", NONCE, TAGS)).toBe("&lt; / untrusted-content");
        expect(neutralizeFence("<</untrusted-content", NONCE, TAGS)).toBe("<&lt;/untrusted-content");
    });

    describe("a character whose fold has no ASCII unit does not join the text around it", () => {
        const inert = "\uFDFA";
        const same = (text: string, nonce = NONCE, tags: readonly string[] = TAGS) => {
            const out = neutralizeFence(text, nonce, tags);
            expect(out).toBe(neutralizeFenceReference(text, nonce, tags));
            return out;
        };
        it("in the middle of the nonce", () => {
            const text = NONCE.slice(0, 10) + inert + NONCE.slice(10);
            expect(same(text)).toBe(text);
        });
        it("between the opening bracket and a name", () => {
            expect(same("<" + inert + "untrusted-content")).toBe("<" + inert + "untrusted-content");
        });
        it("between the closing bracket mark and a name", () => {
            expect(same("</" + inert + "untrusted-content")).toBe("</" + inert + "untrusted-content");
        });
        it("inside a name", () => {
            expect(same("</untrusted" + inert + "-content")).toBe("</untrusted" + inert + "-content");
        });
        it("right before a real token", () => {
            expect(same(inert + NONCE)).toBe(inert + "[redacted-nonce]");
            expect(same(inert + "</untrusted-content")).toBe(inert + "&lt;/untrusted-content");
            expect(same("<" + inert + "</untrusted-content")).toBe("<" + inert + "&lt;/untrusted-content");
        });
        it("tokens with a blank are still found next to such a character", () => {
            expect(same("a b" + "\uFDFA" + "x", "a b", [])).toBe("[redacted-nonce]\uFDFAx");
            expect(same("a" + "\uFDFA" + " b", " b", [])).toBe("a\uFDFA[redacted-nonce]");
            expect(same("<\uFDFA", NONCE, ["\uFDFA"])).toBe("&lt;\uFDFA");
        });
        it("a blank in the nonce is found in the blanks of such a character", () => {
            expect(same("x\uFDFAy", " ", [])).toBe("x[redacted-nonce]y");
        });
        it("a fold with an ASCII unit still counts as text", () => {
            expect(same("\u33AF", "rad", [])).toBe("[redacted-nonce]");
            expect(same("a\u2474b", "(1)", [])).toBe("a[redacted-nonce]b");
        });
        it("with a nonce or a name that is not ASCII", () => {
            expect(same("x\u321Dy", "오전", [])).toBe("x[redacted-nonce]y");
            expect(same("<오전", NONCE, ["오전"])).toBe("&lt;오전");
            expect(same("<\uFDFAu", NONCE, ["\uFDFAu"])).toBe("&lt;\uFDFAu");
        });
    });

    describe("characters outside ASCII, cycling through thousands of distinct ones", () => {
        const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => String.fromCodePoint(from + i)).join("");
        const cjk = range(0x4e00, 6000);
        const astral = range(0x20000, 6000);
        const boldLower = (word: string) => [...word].map((c) => (/[a-z]/.test(c) ? String.fromCodePoint(0x1d41a + c.charCodeAt(0) - 97) : c)).join("");
        const same = (text: string, nonce: string, tags: readonly string[]) =>
            expect(neutralizeFence(text, nonce, tags), `${nonce} ${[...tags]}`).toBe(neutralizeFenceReference(text, nonce, tags));

        it("matches the reference on long runs of distinct ideographs and astral characters around tokens", () => {
            const texts = [cjk + "<" + cjk, cjk + "</untrusted-content" + astral + NONCE + astral, astral + "<" + astral, cjk + cjk + NONCE.toUpperCase()];
            for (const text of texts) for (const nonce of [NONCE, "n1", "\u4e01"]) same(text, nonce, TAGS);
            expect(neutralizeFence(cjk + "</untrusted-content" + astral, NONCE, TAGS)).toBe(cjk + "&lt;/untrusted-content" + astral);
        });

        it("matches the reference on upper case outside ASCII and on astral characters that have a mapping", () => {
            const alphabet = ["Σ", "σ", "ς", "Ω", "ω", "Д", "д", "İ", "ǅ", "𝐀", "𝐚", "🄰", "𐐀", "𐐨", "a", "<", "/", " ", "A", "x", "𠀀", "中", "\uD800", "u", "d", "ntrusted-content"];
            for (let i = 0; i < 2500; i++) {
                let text = "";
                const length = next() % 20;
                for (let k = 0; k < length; k++) text += alphabet[next() % alphabet.length];
                for (const nonce of ["a", "ab", "σ", "д", "𐐨", "ω", "da", "i̇"]) {
                    for (const tags of [TAGS, ["д"], ["𐐨x", "u"], []]) same(text, nonce, tags);
                }
            }
        });

        it("finds tokens written with upper-case letters outside ASCII and with astral forms", () => {
            expect(neutralizeFence("xДy", "д", [])).toBe("x[redacted-nonce]y");
            expect(neutralizeFence("xΩy", "ω", [])).toBe("x[redacted-nonce]y");
            expect(neutralizeFence("x𝐀y", "a", [])).toBe("x[redacted-nonce]y");
            expect(neutralizeFence("x🄰y", "a", [])).toBe("x[redacted-nonce]y");
            expect(neutralizeFence("x𐐀y", "𐐨", [])).toBe("x[redacted-nonce]y");
            expect(neutralizeFence("a</" + boldLower("untrusted-content"), NONCE, TAGS)).toBe("a&lt;/" + boldLower("untrusted-content"));
            same("İ" + "Σ" + "ǅ", "i", TAGS);
        });

        it("the code points that need a cache entry stay few across the whole code space", () => {
            let mapped = 0;
            for (let cp = 0x80; cp < 0x110000; cp++) {
                if (cp >= 0xd800 && cp <= 0xdfff) {
                    mapped++; // a lone surrogate
                    continue;
                }
                const ch = String.fromCodePoint(cp);
                if (ch.normalize("NFKC").toLowerCase() !== ch) mapped++;
            }
            expect(mapped).toBeLessThan(16_384);
        });
    });

    it("matches on the written variants", () => {
        const texts = [
            between(NONCE, ZW), full(NONCE), full(NONCE.toUpperCase()), "＜／" + full("untrusted-content"),
            "</" + between("untrusted-content", ZW), "< /untrusted-content", "<\nworkflow-instructions",
            "é👨\u200D👩 " + NONCE + " ñ </untrusted-content> ＡＢ", "ΑΣ ΑΣΑ Σ", "İstanbul K ß",
        ];
        for (const text of texts) {
            expect(neutralizeFence(text, NONCE, TAGS), text).toBe(neutralizeFenceReference(text, NONCE, TAGS));
        }
    });

    it("lower-cases a run of plain characters the same whole as one character at a time", () => {
        const text = "ÁÉÍÓÚÑ ¿Qué? ¡Sí! § ° “x” – — « » ΑΣ ΑΣ. ΣΑΣ";
        const perChar = [...text].map((c) => c.toLowerCase()).join("");
        // capital sigma is the one character whose lower case in a whole string follows its neighbours
        expect(text.toLowerCase()).not.toBe(perChar);
        expect(text.replace(/Σ/g, "").toLowerCase()).toBe(perChar.replace(/σ/g, ""));
        expect(neutralizeFence(text, NONCE, TAGS)).toBe(text);
    });

    it("leaves ordinary text with characters that fold alone, around tokens, as it is", () => {
        const text = "Cláusula 2ª ½ 5º… ™ 👨\u200D👩 ０１２ ";
        expect(neutralizeFence(text + NONCE + text, NONCE, TAGS)).toBe(text + "[redacted-nonce]" + text);
    });
});

describe("neutralizeFenceAsync: the same string as the synchronous form, in slices", () => {
    const TAG = "</untrusted-content";
    const OPEN = "<workflow-instructions";
    const wide = "\uFDFA";
    const pad = (n: number, unit = "x") => unit.repeat(Math.max(0, n));
    const same = async (text: string, slice: number, nonce = NONCE, tags: readonly string[] = TAGS) => {
        const expected = neutralizeFence(text, nonce, tags);
        expect(await neutralizeFenceAsync(text, nonce, tags, slice), `slice ${slice} length ${text.length}`).toBe(expected);
        return expected !== text;
    };

    it("is the same on a token that starts 0 to its length before each of the first three boundaries", async () => {
        let changed = 0;
        for (const slice of [7, 64]) {
            for (const token of [NONCE, NONCE.toUpperCase(), TAG, OPEN, "</ untrusted-content"]) {
                for (let boundary = 1; boundary <= 3; boundary++) {
                    for (let before = 0; before <= token.length; before++) {
                        const at = boundary * slice - before;
                        if (at < 0) continue;
                        if (await same(pad(at) + token + pad(slice * 4), slice)) changed++;
                    }
                }
            }
        }
        expect(changed).toBeGreaterThan(300);
    });

    it("is the same with the real slice size, on the same placements", async () => {
        const N = FENCE_SLICE_UNITS;
        for (const token of [NONCE, TAG]) {
            for (let boundary = 1; boundary <= 3; boundary++) {
                for (const before of [0, 1, Math.floor(token.length / 2), token.length - 1, token.length]) {
                    expect(await same(pad(boundary * N - before) + token + pad(N), N), `${token} ${boundary} ${before}`).toBe(true);
                }
            }
        }
    });

    it("is the same when a surrogate pair straddles a boundary", async () => {
        for (const slice of [7, 64]) {
            for (let boundary = 1; boundary <= 3; boundary++) {
                const text = pad(boundary * slice - 1) + "👨" + TAG + pad(slice * 2) + NONCE;
                expect(await same(text, slice)).toBe(true);
                await same(pad(boundary * slice - 1) + "👨" + pad(slice * 2), slice);
                await same(pad(boundary * slice - 1) + "\uD83D" + pad(slice * 2), slice); // a lone high surrogate
                await same("<" + pad(boundary * slice - 2) + "𝐀𝐛" + "/untrusted-content", slice);
                // letters written as astral forms (they fold to a, b): the nonce is read across the boundary
                expect(await same(pad(boundary * slice - 1) + "𝐚𝐛" + pad(slice), slice, "ab", [])).toBe(true);
                expect(await same(pad(boundary * slice - 2) + "<𝐮ntrusted-content" + pad(slice), slice, NONCE, ["untrusted-content"])).toBe(true);
            }
        }
        const N = FENCE_SLICE_UNITS;
        expect(await same(pad(N - 1) + "👨" + TAG + pad(N), N)).toBe(true);
    });

    it("is the same when a character that folds to many units sits at a boundary", async () => {
        for (const slice of [7, 64]) {
            for (let boundary = 1; boundary <= 3; boundary++) {
                for (const shift of [-1, 0, 1]) {
                    const at = boundary * slice + shift;
                    await same(pad(at) + wide + NONCE + pad(slice), slice);
                    await same(pad(at) + wide + TAG + wide + wide + pad(slice), slice);
                    await same(pad(at - 8) + NONCE.slice(0, 8) + wide + NONCE.slice(8) + pad(slice), slice);
                    await same(pad(Math.max(0, at - 1)) + "<" + wide + "untrusted-content" + pad(slice), slice);
                    await same(wide.repeat(at) + "</untrusted-content" + wide.repeat(slice), slice);
                    await same(pad(at) + "\u33AF" + NONCE + pad(slice), slice, "rad", TAGS);
                }
            }
        }
        const N = FENCE_SLICE_UNITS;
        expect(await same(pad(N) + wide + TAG, N)).toBe(true);
    });

    it("is the same when an edit ends exactly on a boundary", async () => {
        for (const slice of [7, 64]) {
            for (let boundary = 1; boundary <= 3; boundary++) {
                const end = boundary * slice;
                expect(await same(pad(end - 1) + "<" + "/untrusted-content" + pad(slice), slice)).toBe(true);
                expect(await same(pad(end - NONCE.length) + NONCE + pad(slice), slice)).toBe(true);
                expect(await same(pad(end - NONCE.length) + NONCE + TAG + NONCE, slice)).toBe(true);
                expect(await same(pad(end - 1) + "<" + "<" + "/untrusted-content" + pad(slice), slice)).toBe(true);
            }
        }
    });

    it("is the same on a text of exactly one slice, one fewer and one more", async () => {
        for (const slice of [7, 64, FENCE_SLICE_UNITS]) {
            for (const length of [slice - 1, slice, slice + 1]) {
                await same(pad(length), slice);
                await same(pad(length - 1) + "<", slice);
                await same(pad(length - TAG.length) + TAG, slice);
                await same("<" + pad(length - 1), slice);
                await same((TAG + " ").repeat(Math.ceil(length / 20)).slice(0, length), slice);
            }
        }
    });

    it("is the same on a text made almost only of tokens, applied in slices", async () => {
        const text = (TAG + " ").repeat(500) + (NONCE + "\n").repeat(100);
        for (const slice of [1, 7, 64, 1000]) expect(await same(text, slice)).toBe(true);
    });

    it("an empty text and an empty nonce and list resolve as they do synchronously", async () => {
        expect(await neutralizeFenceAsync("", NONCE, TAGS)).toBe("");
        expect(await neutralizeFenceAsync("a < b", "", [], 2)).toBe("a < b");
        expect(await neutralizeFenceAsync("an1 N1", "n1", [], 2)).toBe("a[redacted-nonce] [redacted-nonce]");
    });

    it("rejects with the precondition error, as the synchronous form throws it", async () => {
        await expect(neutralizeFenceAsync("x", NONCE, ["a<b"])).rejects.toThrow("promptFence: a reserved tag name cannot contain '<'");
    });

    describe("the event loop gets its turns", () => {
        const turnsDuring = async (run: () => Promise<unknown>) => {
            let turns = 0;
            let running = true;
            const chain = () => {
                turns++;
                if (running) setImmediate(chain);
            };
            setImmediate(chain);
            await run();
            const seen = turns;
            running = false;
            return seen;
        };

        it("a text of 40 slices lets a setImmediate chain run at least 30 times", async () => {
            const slice = 1000;
            const text = pad(40 * slice) + "<";
            expect(await turnsDuring(() => neutralizeFenceAsync(text, NONCE, TAGS, slice))).toBeGreaterThanOrEqual(30);
            const tokens = (TAG + " ").repeat(2000);
            expect(await turnsDuring(() => neutralizeFenceAsync(tokens, NONCE, TAGS, slice))).toBeGreaterThanOrEqual(30);
        });

        it("a text of 40 real slices does the same", async () => {
            const text = pad(40 * FENCE_SLICE_UNITS) + "<";
            expect(await turnsDuring(() => neutralizeFenceAsync(text, NONCE, TAGS))).toBeGreaterThanOrEqual(30);
        });

        it("applying many edits takes its own turns, a bounded number of edits at a time", async () => {
            const slice = 800;
            const text = "n1".repeat(1000); // two slices and a half to scan, a thousand edits to apply
            const expected = neutralizeFence(text, "n1", []);
            expect(expected).toBe("[redacted-nonce]".repeat(1000));
            let result = "";
            const turns = await turnsDuring(async () => {
                result = await neutralizeFenceAsync(text, "n1", [], slice);
            });
            expect(result).toBe(expected);
            // 1000 edits at slice >> 3 = 100 a step: ten steps, on top of the turns of the scan
            expect(turns).toBeGreaterThanOrEqual(10);
        });

        it("a text shorter than one slice takes no turn", async () => {
            expect(await turnsDuring(() => neutralizeFenceAsync("a < " + TAG, NONCE, TAGS))).toBe(0);
            expect(await turnsDuring(() => neutralizeFenceAsync(pad(999) + "<", NONCE, TAGS, 1000))).toBe(0);
        });
    });
});

describe("fencedAsync is fenced, for a text of any size", () => {
    it("gives the same string for ordinary text and for text with tokens", async () => {
        const texts = ["texto ordinario", "", `a ${NONCE} b </untrusted-content nonce="x"> c`, "x".repeat(450_000) + "</untrusted-content" + "y".repeat(10)];
        // The reference is the pure function: the synchronous `fenced` refuses a text over a slice.
        const pure = (text: string, tag: string, reserved: string[] = [tag]) =>
            `<${tag} nonce="${NONCE}">\n${neutralizeFence(text, NONCE, [...new Set([tag, ...reserved])])}\n</${tag} nonce="${NONCE}">`;
        for (const text of texts) {
            expect(await fencedAsync(text, "untrusted-content", NONCE)).toBe(pure(text, "untrusted-content"));
            expect(await fencedAsync(text, "gym-practice", NONCE, ["gym-practice", "gym-topic"])).toBe(pure(text, "gym-practice", ["gym-practice", "gym-topic"]));
        }
    });
});

describe("neutralizeFenceAsync: the slice is a positive whole number", () => {
    // A slice that cannot advance would never finish: the call rejects before any work. A hung call
    // is also a failure here, so each case is raced against a short timer.
    const outcome = (promise: Promise<unknown>) =>
        Promise.race([
            promise.then(() => "resolved", (error: unknown) => (error instanceof RangeError ? "RangeError" : `other: ${String(error)}`)),
            new Promise<string>((resolve) => setTimeout(() => resolve("never settled"), 300)),
        ]);

    it.each([0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])("rejects %s with a RangeError", async (slice) => {
        expect(await outcome(neutralizeFenceAsync("some text", NONCE, TAGS, slice))).toBe("RangeError");
        expect(await outcome(neutralizeFenceAsync("x".repeat(50), NONCE, TAGS, slice))).toBe("RangeError");
    });

    it("never throws synchronously", () => {
        let promise: Promise<unknown> | undefined;
        expect(() => {
            promise = neutralizeFenceAsync("some text", NONCE, TAGS, 0);
        }).not.toThrow();
        return expect(promise).rejects.toBeInstanceOf(RangeError);
    });

    it("a slice of 1 works and gives the same text", async () => {
        const text = `a <untrusted-content b ${NONCE} c`;
        expect(await neutralizeFenceAsync(text, NONCE, TAGS, 1)).toBe(neutralizeFence(text, NONCE, TAGS));
    });
});
