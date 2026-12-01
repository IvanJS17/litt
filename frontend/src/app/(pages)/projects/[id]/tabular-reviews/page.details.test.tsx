import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Suspense, type ReactNode } from "react";
import type { TabularReview } from "@/app/components/shared/types";
import { MikeApiError } from "@/app/lib/mikeApi";
import ProjectTabularReviewsPage from "./page";

const { updateReview } = vi.hoisted(() => ({ updateReview: vi.fn() }));
const review = { id: "r1", title: "Review", project_id: "p1", user_id: "me", access_role: "owner" } as unknown as TabularReview;

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    updateTabularReview: updateReview,
    listProjectReviewCreators: vi.fn(async () => []),
}));
vi.mock("@/app/components/projects/ProjectWorkspace", () => ({
    ProjectSectionToolbar: () => null,
    useProjectWorkspace: () => ({ project: { id: "p1", documents: [] }, projectId: "p1", search: "", setOwnerOnlyAction: vi.fn() }),
}));
vi.mock("@/app/hooks/usePaginatedTabularReviews", () => ({
    usePaginatedTabularReviews: () => ({
        reviews: [review], setReviews: vi.fn(), loading: false, loadingMore: false, hasMore: false, error: null, loadMoreError: null,
        loadMore: vi.fn(), retry: vi.fn(), selectedReviewIds: [], setSelectedReviewIds: vi.fn(), selectAllMatching: vi.fn(), selectingAll: false,
        getReviewOwnerId: () => "me",
    }),
}));
vi.mock("@/app/components/tabular/ReviewsListTable", () => ({
    ReviewsListTable: ({ onOpenDetails }: { onOpenDetails: (r: TabularReview) => void }) => <button onClick={() => onOpenDetails(review)}>open details</button>,
}));
vi.mock("@/app/components/tabular/TabularReviewDetailsModal", () => ({
    TabularReviewDetailsModal: ({ open, onSave }: { open: boolean; onSave: (v: { title: string; projectId?: string | null }) => Promise<void> }) =>
        open ? <button onClick={() => void onSave({ title: "Renamed", projectId: "p1" })}>save details</button> : null,
}));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
    MfaVerificationPopup: ({ open, onVerified }: { open: boolean; onVerified: () => void }) =>
        open ? <button onClick={onVerified}>verify second factor</button> : null,
}));
vi.mock("@/app/components/shared/PageHeader", () => ({ PageHeader: ({ children }: { children: ReactNode }) => <header>{children}</header> }));

// `use(params)` reads an already settled promise without suspending.
const params = Object.assign(Promise.resolve({ id: "p1" }), { status: "fulfilled", value: { id: "p1" } });

beforeEach(() => vi.clearAllMocks());

describe("project reviews: saving details", () => {
    it("sends only the title (the review is already in this matter) and repeats the save once the second factor is verified", async () => {
        updateReview
            .mockRejectedValueOnce(new MikeApiError({ message: "MFA verification required", status: 403, code: "mfa_verification_required" }))
            .mockResolvedValueOnce({ ...review, title: "Renamed" });
        render(<Suspense fallback={null}><ProjectTabularReviewsPage params={params} /></Suspense>);
        fireEvent.click(await screen.findByText("open details"));
        fireEvent.click(await screen.findByText("save details"));
        fireEvent.click(await screen.findByText("verify second factor"));
        await waitFor(() => expect(updateReview).toHaveBeenCalledTimes(2));
        expect(updateReview).toHaveBeenLastCalledWith("r1", { title: "Renamed" });
    });
});
