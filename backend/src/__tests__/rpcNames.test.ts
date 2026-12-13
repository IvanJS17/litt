import { describe, expect, it } from "vitest";
import { dynamicNames, scanRpcNames, type Source } from "./helpers/rpcNames";

// The scanner of serviceRoleCallees.postgres.test.ts, proved on small fixtures (no Postgres): each gap the first version had.
const files = (...texts: string[]): Source[] => texts.map((text, i) => ({ file: `f${i}.ts`, text }));
const FUNCTIONS = ["alpha_one", "alpha_two", "beta_run", "gamma_x_tail", "delta_a", "delta_b", "merge_thing", "unrelated_fn"];
const known = (name: string): boolean => FUNCTIONS.includes(name);
const names = (map: Map<string, string>): string[] => [...map.keys()].sort();

describe("rpc name scanner", () => {
    it("reads literal names in all quote styles, with a type argument and for callRpc", () => {
        const scan = scanRpcNames(
            files(`db.rpc("alpha_one", {}); db.rpc<Row>('alpha_two'); db.rpc(\`beta_run\`); callRpc(client, "delta_a", {});`),
        );
        expect(names(scan.literal)).toEqual(["alpha_one", "alpha_two", "beta_run", "delta_a"]);
        expect(scan.dynamicFiles).toEqual([]);
    });

    it("ignores a function declaration and the word inside a longer identifier", () => {
        const scan = scanRpcNames(files(`async function callRpc(client, name) {}\nfunction rpc(a) {}\nconst x = myrpc("alpha_one");`));
        expect(scan.literal.size).toBe(0);
        expect(scan.dynamicFiles).toEqual([]);
    });

    it("catches a backtick name with a template prefix, a template suffix and a concatenation", () => {
        const scan = scanRpcNames(files("db.rpc(`alpha_${kind}`, {}); db.rpc(`${kind}_tail`); db.rpc(\"delta_\" + which, {});"));
        expect(scan.patterns).toHaveLength(3);
        expect(scan.dynamicFiles).toEqual([]);
        const { viaPattern } = dynamicNames(scan, FUNCTIONS, known);
        expect(names(viaPattern)).toEqual(["alpha_one", "alpha_two", "delta_a", "delta_b", "gamma_x_tail"]);
        expect(viaPattern.get("beta_run")).toBeUndefined();
    });

    it("a template with nothing static is a non-literal call (the file falls back to its quoted names)", () => {
        const scan = scanRpcNames(files("const n = pick(); db.rpc(`${n}`); const used = \"beta_run\";"));
        expect(scan.patterns).toHaveLength(0);
        expect(scan.dynamicFiles).toHaveLength(1);
        expect(names(dynamicNames(scan, FUNCTIONS, known).viaNonLiteral)).toEqual(["beta_run"]);
    });

    it("catches callRpc(c, X) with a non-literal X", () => {
        const scan = scanRpcNames(files(`const NAMES = ["alpha_one"]; for (const n of list) await callRpc(c, n, {}); callRpc(c, pick(a), {}); const q = "beta_run";`));
        // «n» and «pick(a)» are not constants: the file is dynamic and counts its quoted names and its constants' values.
        expect(scan.dynamicFiles).toHaveLength(1);
        expect(names(dynamicNames(scan, FUNCTIONS, known).viaNonLiteral)).toEqual(["alpha_one", "beta_run"]);
    });

    it("resolves a name from a constant of ANOTHER file: a string, an array and a frozen object", () => {
        const scan = scanRpcNames(
            files(
                `export const MERGE_FUNCTION = "merge_thing";\nexport const LIST = ["alpha_one", "alpha_two"] as const;\nexport const RPC_NAMES = Object.freeze({\n  first: "delta_a",\n  second: "delta_b",\n});`,
                `import { MERGE_FUNCTION, RPC_NAMES, LIST } from "./a";\nawait db.rpc(MERGE_FUNCTION, { x: 1 });\nawait rpc(client, RPC_NAMES.first, {});\nawait client.rpc(RPC_NAMES.second, args);\nfor (const i of [0, 1]) await db.rpc(LIST[i], {});`,
            ),
        );
        expect(names(scan.viaConstant)).toEqual(["alpha_one", "alpha_two", "delta_a", "delta_b", "merge_thing"]);
        // a member names exactly one function, not all the object's values
        const one = scanRpcNames(files(`const R = Object.freeze({ a: "delta_a", b: "delta_b" });\ndb.rpc(R.a);`));
        expect(names(one.viaConstant)).toEqual(["delta_a"]);
        expect(one.dynamicFiles).toEqual([]);
    });

    it("a constant that no file defines leaves the file dynamic; a local variable in a function is not a shared constant", () => {
        const scan = scanRpcNames(files(`import { MISSING } from "./x";\ndb.rpc(MISSING, {});`, `function f() {\n  const name = "unrelated_fn";\n}\nfunction g(name: string) { return db.rpc(name, {}); }`));
        expect(scan.dynamicFiles.map((s) => s.file)).toEqual(["f0.ts", "f1.ts"]);
        expect(scan.constants.has("name")).toBe(false);
        expect(scan.viaConstant.size).toBe(0);
    });

    it("a dynamic file counts constants it defines or imports by name, whatever the loop variable is called", () => {
        const scan = scanRpcNames(files(`export const BATCH = ["delta_a", "delta_b"];`, `import { BATCH } from "./a";\nfor (const fn of BATCH) await db.rpc(fn, {});\nconst other = "unrelated_fn";`));
        expect(names(dynamicNames(scan, FUNCTIONS, known).viaNonLiteral)).toEqual(["delta_a", "delta_b", "unrelated_fn"]);
    });

    it("a ternary and a spread are non-literal calls", () => {
        const scan = scanRpcNames(files(`db.rpc(ok ? "alpha_one" : "alpha_two", {});\ndb.rpc(...args);`));
        expect(scan.dynamicFiles).toHaveLength(1);
        expect(names(dynamicNames(scan, FUNCTIONS, known).viaNonLiteral)).toEqual(["alpha_one", "alpha_two"]);
    });

    it("reads the real source layout: a call with a helper client, a string with parentheses and a nested template", () => {
        const scan = scanRpcNames(files("await rpc(client, DRIVE.begin, { note: \"a (b), c\" });\nawait db.rpc(`alpha_${`${x}`}`, { p: (1) });\nconst DRIVE = Object.freeze({ begin: \"delta_a\" });"));
        expect(names(scan.viaConstant)).toEqual(["delta_a"]);
        expect(scan.patterns).toHaveLength(1);
        expect(names(dynamicNames(scan, FUNCTIONS, known).viaPattern)).toEqual(["alpha_one", "alpha_two"]);
    });
});
