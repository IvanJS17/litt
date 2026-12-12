import { transformAsync } from "@babel/core";
import type { Plugin } from "vite";

// Production builds run the React Compiler (next.config.ts: `reactCompiler: true`,
// default options). Unit tests used to run without it, so a hook that the compiler
// breaks passed every test and failed on screen (documentState.ts, 2026-12-12: a
// module-level Map read in a hook body was memoized by its key and never updated).
// This plugin compiles the hooks and client-library modules under test with the same
// compiler and options, so those tests see what production runs.
//
// Scope: the client-library and hooks sources that EXPORT a hook (where shared stores live).
// The compiler leaves other modules as they are, and compiled code adds cache-hit arms to
// coverage, so only what needs it is compiled. Components are covered by their own suites and
// by e2e; widen COMPILED if a component needs the same guard.
const COMPILED = /\/src\/app\/(lib|hooks)\/(?!.*\.test\.)[^/]+\.(ts|tsx)$/;
const EXPORTS_A_HOOK = /^export (?:function|const) use[A-Z]/m;

export function reactCompilerForTests(): Plugin {
    return {
        name: "litt:react-compiler-for-tests",
        enforce: "pre",
        async transform(code, id) {
            const path = id.split("?")[0]!;
            if (!COMPILED.test(path) || !EXPORTS_A_HOOK.test(code)) return null;
            const result = await transformAsync(code, {
                filename: path,
                babelrc: false,
                configFile: false,
                sourceMaps: true,
                parserOpts: { plugins: ["typescript", "jsx"] },
                plugins: ["babel-plugin-react-compiler"],
            });
            if (!result?.code) return null;
            return { code: result.code, map: result.map ?? null };
        },
    };
}
