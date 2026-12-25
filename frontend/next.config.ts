import { execFileSync } from "node:child_process";
import path from "node:path";
import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import createNextIntlPlugin from "next-intl/plugin";
import { withSentryConfig } from "@sentry/nextjs/config";
import type { resolveSourceCommit as ResolveSourceCommit } from "@mike/client";
import { NOINDEX_DIRECTIVE, noindexHeaderSource } from "./src/app/lib/searchIndexing";
import { apiHeadersRule, protectionHeadersRule } from "./src/app/lib/securityHeaders";

// The repository root: the parent of this directory, here and in the Docker
// image (frontend/Dockerfile mirrors the layout at /app/frontend and
// /app/packages). The shared packages the app imports, @mike/ui and
// @mike/client (packages/ui, packages/client), live there.
const REPO_ROOT = path.resolve(__dirname, "..");

// next-intl reads the request's locale and catalog from this file
// (cookie, then Accept-Language, then es-MX). See src/i18n/request.ts.
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
    /* config options here */
    reactCompiler: true,
    // The production image (frontend/Dockerfile) sets NEXT_OUTPUT=standalone
    // so it ships only the traced server files, not the full dependency tree.
    // `next start` (e2e, local) keeps the default output.
    ...(process.env.NEXT_OUTPUT === "standalone"
        ? {
              output: "standalone" as const,
              // Sentry registers its Node diagnostics hook by file URL, so the
              // standalone trace otherwise omits the hook's ESM dependencies.
              outputFileTracingIncludes: {
                  "/*": [
                      "./node_modules/@sentry/{server-runtime-injection,core,server-utils}/build/esm/**/*.{js,json}",
                      "./node_modules/@sentry/conventions/dist/*.mjs",
                  ],
              },
          }
        : {}),
    typescript: {
        // `next build` type-checks this program instead of tsconfig.json. It
        // excludes test files, so the production image (built from an
        // allowlisted Docker context, see Dockerfile) never depends on test
        // fixtures or sibling apps. Tests are type-checked by `npm run
        // typecheck` (tsc over tsconfig.json) in CI instead.
        tsconfigPath: "tsconfig.build.json",
    },
    turbopack: {
        // Turbopack resolves nothing outside its root, and Next uses the same
        // directory as outputFileTracingRoot (the two must agree). The root
        // is therefore the repository, so the tsconfig `paths` aliases for the
        // shared packages resolve; standalone output nests under frontend/.
        root: REPO_ROOT,
    },
    experimental: {
        // Webpack builds (`next build --webpack`) transpile only files under
        // this directory unless told otherwise; the shared packages live one
        // level up.
        externalDir: true,
    },
    webpack: (config) => {
        // The shared packages have no node_modules of their own. A bare import
        // from a file under packages/ walks up to the repository root and never
        // reaches this directory's node_modules, so add it as the fallback
        // (word-addin/webpack.config.js does the same for the add-in).
        config.resolve.modules = [
            ...(config.resolve.modules ?? ["node_modules"]),
            path.join(__dirname, "node_modules"),
        ];
        return config;
    },
    // Do not announce the framework in every response.
    poweredByHeader: false,
    // Invitation-only beta: every response asks search engines not to list
    // it, except the public pages in lib/searchIndexing.ts's allowlist.
    async headers() {
        return [
            {
                source: noindexHeaderSource(),
                headers: [{ key: "X-Robots-Tag", value: NOINDEX_DIRECTIVE }],
            },
            // Browser protection on every path, with none of the exclusions
            // above (lib/securityHeaders.ts; the policy itself is src/proxy.ts).
            protectionHeadersRule(),
            // After it, so that it wins: what the backend answers under /api.
            apiHeadersRule(),
            // The start page's pictures and fonts (public/portada/art, fonts) are
            // big and never change under the same name: a day in the browser
            // instead of Next's default of revalidating on every visit. Last,
            // because searchIndexing.test.ts reads the noindex rule as the first.
            {
                source: "/portada/:folder(art|fonts)/:path*",
                headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
            },
        ];
    },
    // /account and /account/* move permanently to /settings in src/proxy.ts.
    skipTrailingSlashRedirect: true,
};

export default async function config(phase: string): Promise<NextConfig> {
    // AGPL-3.0 §13: the commit this build serves, inlined for the "Código
    // fuente" link. `next build` fails without GIT_SHA; `next dev` falls back
    // to the checkout's HEAD. The file is loaded by its source path, as
    // word-addin/webpack.config.js does: Node loads this config outside the
    // bundler, and the @mike/client barrel imports use-intl, which a file
    // under packages/ cannot resolve from here.
    const { resolveSourceCommit }: { resolveSourceCommit: typeof ResolveSourceCommit } = await import(
        // A path, not a file: URL: the config is compiled to require().
        path.join(REPO_ROOT, "packages", "client", "src", "sourceCommit.mjs")
    );
    const sourceCommit = resolveSourceCommit({
        explicit: process.env.GIT_SHA,
        production: phase === PHASE_PRODUCTION_BUILD,
        readGitHead: () =>
            execFileSync("git", ["rev-parse", "HEAD"], {
                cwd: __dirname,
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
            }),
    });
    // Sentry's build plugin wires the instrumentation files into the bundle.
    // Nothing leaves the build machine: no telemetry about the build, and no
    // source maps are generated or uploaded (that needs SENTRY_AUTH_TOKEN at
    // build time and is left for a later change). The release is the commit.
    return withSentryConfig(
        withNextIntl({ ...nextConfig, env: { LITT_SOURCE_COMMIT: sourceCommit } }),
        {
            silent: true,
            telemetry: false,
            release: { name: sourceCommit },
            sourcemaps: { disable: true },
        },
    );
}
