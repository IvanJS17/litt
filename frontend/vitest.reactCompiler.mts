import { transformAsync } from "@babel/core";
import type { Plugin } from "vite";

// Production builds run the React Compiler (next.config.ts: `reactCompiler: true`,
// default options). Unit tests used to run without it, so a hook that the compiler
// breaks passed every test and failed on screen (documentState.ts, 2026-12-12: a
// module-level Map read in a hook body was memoized by its key and never updated).
// This plugin compiles the hooks and client-library modules under test with the same
// compiler and options, so those tests see what production runs.
//
// Scope: an explicit list of the modules whose hooks read shared module-level state, so a test of
// them sees what production runs. It is a list, not a folder: compiled code changes render
// timing a little, and suites written without it (e.g. the step-up prompt's) must not move under
// a change they did not ask for. Add a module here when it exports a hook over a shared store and
// give it a test that changes the store after the first render (docs/frontend-testing.md).
const COMPILED = [
    "/src/app/lib/documentState.ts",
];

export function reactCompilerForTests(): Plugin {
    return {
        name: "litt:react-compiler-for-tests",
        enforce: "pre",
        async transform(code, id) {
            const path = id.split("?")[0]!;
            if (!COMPILED.some((file) => path.endsWith(file))) return null;
            const result = await transformAsync(code, {
                filename: path,
                babelrc: false,
                configFile: false,
                sourceMaps: true,
                parserOpts: { plugins: ["typescript", "jsx"] },
                plugins: ["babel-plugin-react-compiler"],
            });
            if (!result?.code) return null;
            // As text: Babel 8 types the map's lists as read-only and nullable, which Vite's object form refuses.
            return { code: result.code, map: result.map ? JSON.stringify(result.map) : null };
        },
    };
}
