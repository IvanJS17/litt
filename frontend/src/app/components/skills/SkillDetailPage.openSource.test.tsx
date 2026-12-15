import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    getSkill,
    getSkillPeople,
    listSkillShares,
} from "@/app/lib/mikeApi";
import type { Skill } from "../shared/types";
import { SkillDetailPage } from "./SkillDetailPage";

// The deployment flag that would show upstream's "Open source this" action.
// The page reads it when the module loads, hence hoisted.
vi.hoisted(() => {
    process.env.NEXT_PUBLIC_WORKFLOW_CONTRIBUTIONS_ENABLED = "true";
});

vi.mock("@/app/hooks/useItemWorkspace", () => ({ useItemWorkspace: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getSkill: vi.fn(),
    getSkillPeople: vi.fn(),
    listSkillShares: vi.fn(),
}));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => ({ get: () => null }),
}));
vi.mock("@/app/contexts/AuthContext", () => ({
    useAuth: () => ({ user: { id: "me", email: "me@firm.test" } }),
}));
vi.mock("@/app/contexts/UserProfileContext", () => ({
    useUserProfile: () => ({ profile: { practiceAreas: [] } }),
}));
vi.mock("@/app/hooks/useQueryParamTab", () => ({
    useQueryParamTab: () => ["prompt", vi.fn()],
}));
vi.mock("@/app/components/ui/markdown-editor", () => ({
    MarkdownEditor: () => null,
}));
vi.mock("./SkillAssets", () => ({ SkillAssets: () => null }));
vi.mock("@/app/components/skills/UseSkillModal", () => ({
    UseSkillModal: () => null,
}));
vi.mock("@/app/components/skills/NewSkillModal", () => ({
    NewSkillModal: () => null,
}));
vi.mock("@/app/components/modals/AddDocumentsModal", () => ({
    AddDocumentsModal: () => null,
}));

const skill = {
    id: "skill-1",
    is_owner: true,
    access_role: "owner",
    org_id: null,
    metadata: {
        title: "Contract Intake",
        type: "assistant",
        language: "English",
        practice: null,
        jurisdictions: null,
    },
    skill_md: "",
} as unknown as Skill;

describe("SkillDetailPage open-source submission (LiTT)", () => {
    beforeEach(() => {
        vi.mocked(getSkill).mockResolvedValue(skill);
        vi.mocked(getSkillPeople).mockResolvedValue({
            owner: { user_id: "me", email: "me@firm.test", display_name: "Me", role: "owner" },
            members: [],
        });
        vi.mocked(listSkillShares).mockResolvedValue([]);
        vi.stubGlobal(
            "matchMedia",
            vi.fn().mockReturnValue({
                matches: true,
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            }),
        );
    });

    it("never offers publishing to upstream's catalog, even with the env flag on", async () => {
        const user = userEvent.setup();
        render(<SkillDetailPage id="skill-1" skillType="assistant" />);
        await user.click(await screen.findByRole("button", { name: "Skill actions" }));
        const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
        expect(items).toContain("Download skill");
        expect(items).not.toContain("Open source this");
        expect(screen.queryByText(/mike-workflows/)).toBeNull();
    });
});
