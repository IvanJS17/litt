// Reads the routes registered by the routers of the backend modules, the way
// they are mounted in memory (not a list kept by hand). Shared by the tests
// that judge which routes carry the second-factor guard.

import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export type Layer = {
    handle: unknown;
    route?: { path: string | string[]; methods: Record<string, boolean>; stack: { handle: unknown }[] };
};
export type Found = { file: string; name: string; stack: Layer[] };

const isRouter = (value: unknown): value is { stack: Layer[] } =>
    typeof value === "function" && Array.isArray((value as { stack?: unknown }).stack);

export const MODULES = resolve(__dirname, "../../modules");

/** Every exported router of the `*.routes.ts` files (all modules, or only `only`, given as `domain/file.routes.ts`). */
export async function routers(only?: string[]): Promise<Found[]> {
    const found: Found[] = [];
    for (const domain of readdirSync(MODULES)) {
        for (const file of readdirSync(join(MODULES, domain)).filter((f) => /\.routes\.ts$/.test(f))) {
            if (only && !only.includes(`${domain}/${file}`)) continue;
            const loaded = (await import(join(MODULES, domain, file))) as Record<string, unknown>;
            for (const [name, value] of Object.entries(loaded)) if (isRouter(value)) found.push({ file: `${domain}/${file}`, name, stack: value.stack });
        }
    }
    return found;
}
