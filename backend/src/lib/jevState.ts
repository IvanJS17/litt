// The `state` LiTT sends Jev when it holds text from outside (a client's WhatsApp message, a request's title, a
// document's text): each such text goes inside a block fenced by the shared builders (`lib/promptFence.ts`, AGENTS
// rule 13), with a nonce drawn for this call, never raw and never protected by a sentence alone. A module that asks
// Jev about outside text builds its state here (`backend/src/__tests__/promptFenceUse.test.ts` checks that every
// caller of `askJev` does).

import { fencedAsync, promptNonce } from "./promptFence";

/** One call's fencing: the same nonce for every text of the call, and the tags of all its blocks reserved. */
export type JevFence = (text: string, tag: string) => Promise<string>;

/**
 * `tags` are the tags of every block the call will write (so none of them can be opened or closed from inside another
 * text). Use the returned function once per outside text.
 */
export function jevFence(tags: readonly string[]): JevFence {
    const nonce = promptNonce();
    return async (text, tag) => await fencedAsync(text, tag, nonce, [...new Set([tag, ...tags])]);
}
