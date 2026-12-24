import { describe, expect, it } from "vitest";
import {
    MOBILE_TABS,
    mobileBackTarget,
    mobilePageMotion,
    mobileParentHref,
    mobilePullToRefresh,
    mobileTabBarHidden,
    mobileTabFor,
    mobileTabTarget,
} from "./mobileTabs";

const tab = (id: string) => MOBILE_TABS.find((entry) => entry.id === id)!;

describe("mobileTabFor", () => {
    it("puts each page under its tab", () => {
        expect(mobileTabFor("/assistant")).toBe("assistant");
        expect(mobileTabFor("/assistant/chat/abc")).toBe("assistant");
        expect(mobileTabFor("/projects/p1/tabular-reviews")).toBe("projects");
        expect(mobileTabFor("/tabular-reviews/r1")).toBe("tabular");
        expect(mobileTabFor("/library/templates")).toBe("library");
        expect(mobileTabFor("/skills")).toBe("more");
        expect(mobileTabFor("/settings/appearance")).toBe("more");
        expect(mobileTabFor("/organizations/o1/settings")).toBe("more");
    });

    it("matches whole segments only", () => {
        expect(mobileTabFor("/projectsx")).toBeNull();
        expect(mobileTabFor("/onboarding/profile")).toBeNull();
    });
});

describe("mobileTabBarHidden", () => {
    it("steps aside in a conversation", () => {
        expect(mobileTabBarHidden("/assistant/chat/abc")).toBe(true);
        expect(mobileTabBarHidden("/projects/p1/assistant/chat")).toBe(true);
        expect(mobileTabBarHidden("/projects/p1/assistant/chat/c1")).toBe(true);
    });

    it("stays on lists and other pages", () => {
        expect(mobileTabBarHidden("/assistant")).toBe(false);
        expect(mobileTabBarHidden("/projects/p1")).toBe(false);
        expect(mobileTabBarHidden("/tabular-reviews/r1")).toBe(false);
    });
});

describe("mobileParentHref", () => {
    it("leads back to the list the conversation came from", () => {
        expect(mobileParentHref("/assistant/chat/abc")).toBe("/assistant");
        expect(mobileParentHref("/projects/p1/assistant/chat/c1")).toBe("/projects/p1");
        expect(mobileParentHref("/projects/p1")).toBeNull();
    });

    it("leads from the chat history to the assistant, keeping the tab bar", () => {
        expect(mobileParentHref("/assistant/chats")).toBe("/assistant");
        expect(mobileTabBarHidden("/assistant/chats")).toBe(false);
        expect(mobileTabFor("/assistant/chats")).toBe("assistant");
    });
});

describe("mobileBackTarget", () => {
    it("leads from a page inside a tab to where it came from", () => {
        expect(mobileBackTarget("/assistant/chat/c1")).toBe("/assistant");
        expect(mobileBackTarget("/assistant/chats")).toBe("/assistant");
        expect(mobileBackTarget("/projects/p1")).toBe("/projects");
        expect(mobileBackTarget("/skills")).toBe("/more");
    });

    it("goes where the page's own back button goes", () => {
        expect(mobileBackTarget("/settings/menu")).toBe("/more");
        expect(mobileBackTarget("/settings/appearance")).toBe("/settings/menu");
        expect(mobileBackTarget("/settings")).toBe("/settings/menu");
        expect(mobileBackTarget("/skills/assistant/1")).toBe("/skills");
        expect(mobileBackTarget("/skills/addons/packs/contratos")).toBe("/skills/addons");
        expect(mobileBackTarget("/skills/addons")).toBe("/skills");
        expect(mobileBackTarget("/playbooks/p1")).toBe("/playbooks");
        expect(mobileBackTarget("/projects/p1/tabular-reviews")).toBe("/projects/p1");
        expect(mobileBackTarget("/tabular-reviews/r1")).toBe("/tabular-reviews");
    });

    it("has nowhere to go from a tab's first page", () => {
        expect(mobileBackTarget("/assistant")).toBeNull();
        expect(mobileBackTarget("/projects")).toBeNull();
        expect(mobileBackTarget("/more")).toBeNull();
        expect(mobileBackTarget("/onboarding")).toBeNull();
    });
});

describe("mobilePullToRefresh", () => {
    it("reloads lists", () => {
        for (const path of ["/projects", "/projects/p1", "/tabular-reviews", "/library", "/assistant/chats", "/skills"]) {
            expect(mobilePullToRefresh(path)).toBe(true);
        }
    });

    it("leaves composers, conversations, forms and menus alone", () => {
        for (const path of ["/assistant", "/assistant/chat/c1", "/projects/p1/assistant/chat", "/projects/p1/assistant", "/settings/appearance", "/more"]) {
            expect(mobilePullToRefresh(path)).toBe(false);
        }
    });
});

describe("mobilePageMotion", () => {
    it("pushes deeper into a tab and pops back up", () => {
        expect(mobilePageMotion("/projects", "/projects/p1")).toBe("nav-forward");
        expect(mobilePageMotion("/projects/p1", "/projects")).toBe("nav-back");
        expect(mobilePageMotion("/assistant/chats", "/assistant/chat/c1")).toBe("nav-forward");
        expect(mobilePageMotion("/assistant/chat/c1", "/assistant")).toBe("nav-back");
        expect(mobilePageMotion("/more", "/skills")).toBe("nav-forward");
        expect(mobilePageMotion("/skills", "/more")).toBe("nav-back");
    });

    it("pushes and pops through the pages under «Más»", () => {
        expect(mobilePageMotion("/more", "/settings/menu")).toBe("nav-forward");
        expect(mobilePageMotion("/settings/menu", "/settings/appearance")).toBe("nav-forward");
        expect(mobilePageMotion("/more", "/settings/appearance")).toBe("nav-forward");
        expect(mobilePageMotion("/settings/appearance", "/settings/menu")).toBe("nav-back");
        expect(mobilePageMotion("/playbooks/p1", "/more")).toBe("nav-back");
    });

    it("crossfades between tabs and between pages side by side", () => {
        expect(mobilePageMotion("/projects/p1", "/library")).toBe("nav-tab");
        expect(mobilePageMotion("/skills", "/playbooks")).toBe("nav-tab");
        expect(mobilePageMotion("/projects/p1", "/projects/p2")).toBe("nav-tab");
    });

    it("keeps a new conversation still when it gets its address", () => {
        expect(mobilePageMotion("/assistant", "/assistant/chat/c1")).toBe("none");
        expect(mobilePageMotion("/projects/p1/assistant/chat", "/projects/p1/assistant/chat/c1")).toBe("none");
    });

    it("does not move outside the tabs or on the same page", () => {
        expect(mobilePageMotion("/onboarding", "/assistant")).toBe("none");
        expect(mobilePageMotion("/projects", "/projects/")).toBe("none");
        // The root is outside the tabs, written with or without its slash.
        expect(mobilePageMotion("/", "/projects")).toBe("none");
        expect(mobilePageMotion("/projects", "")).toBe("none");
    });
});

describe("mobileTabTarget", () => {
    it("reopens another tab where it was left", () => {
        expect(mobileTabTarget(tab("projects"), "assistant", "/projects/p1?view=docs")).toBe("/projects/p1?view=docs");
    });

    it("returns the open tab to its first page", () => {
        expect(mobileTabTarget(tab("projects"), "projects", "/projects/p1")).toBe("/projects");
    });

    it("ignores a remembered page from another tab", () => {
        expect(mobileTabTarget(tab("more"), "assistant", "/projects/p1")).toBe("/more");
        expect(mobileTabTarget(tab("library"), null, null)).toBe("/library");
    });
});
