import { afterEach, expect, it } from "vitest";
import { focusSkipTarget } from "./skipToContent";

afterEach(() => { document.body.innerHTML = ""; });

it("lands on the page's center panel when it marks one", () => {
    document.body.innerHTML = `<main id="main" tabindex="-1"><section id="center" data-skip-target tabindex="-1"></section></main>`;
    focusSkipTarget(document, "main");
    expect(document.activeElement?.id).toBe("center");
});

it("lands on <main> on every other page", () => {
    document.body.innerHTML = `<main id="main" tabindex="-1"></main>`;
    focusSkipTarget(document, "main");
    expect(document.activeElement?.id).toBe("main");
});

it("does nothing, and does not throw, when there is nowhere to land", () => {
    expect(() => focusSkipTarget(document, "main")).not.toThrow();
});
