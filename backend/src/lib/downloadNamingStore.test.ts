import { expect, it } from "vitest";
import { tableDb } from "../__tests__/helpers/tableDb";
import { DEFAULT_DOWNLOAD_NAMING } from "./downloadNaming";
import { resolveDownloadNaming } from "./downloadNamingStore";

const personal = { elements: ["date", "document"], separator: "-", date: "YYYY-MM-DD" };
const firm = { elements: ["matter_name", "document"], separator: "_", date: "DDMMYYYY" };

it("reads the firm's convention in a firm's workspace and the person's only in the personal one", async () => {
    const { db } = tableDb({
        user_profiles: [{ id: "p", user_id: "u", download_naming: personal }],
        organizations: [{ id: "with", download_naming: firm }, { id: "without", download_naming: null }],
    });
    expect(await resolveDownloadNaming(db, "u", "with")).toEqual(firm);
    expect(await resolveDownloadNaming(db, "u", null)).toEqual(personal);
    // A firm that saved none uses the included one, not the person's.
    expect(await resolveDownloadNaming(db, "u", "without")).toEqual(DEFAULT_DOWNLOAD_NAMING);
});
