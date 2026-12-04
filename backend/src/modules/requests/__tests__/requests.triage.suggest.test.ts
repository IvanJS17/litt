import { describe, expect, it } from "vitest";
import { rankOwners, trainingRoute, type OwnerCandidate, type RankInput, type TrainingCandidate, type TrainingRouteInput } from "../requests.triage.suggest";

const person = (user_id: string, over: Partial<OwnerCandidate> = {}): OwnerCandidate => ({
  user_id,
  label: user_id,
  level: null,
  areas: [],
  load: null,
  history: 0,
  mentorInMatter: false,
  ...over,
});
const input = (candidates: OwnerCandidate[], over: Partial<RankInput> = {}): RankInput => ({
  requestId: "r1",
  complexity: "standard",
  urgency: "normal",
  practice: null,
  practiceLabel: null,
  jevUserId: null,
  candidates,
  ...over,
});
const ids = (result: ReturnType<typeof rankOwners>) => result.options.map((option) => option.user_id);

describe("rankOwners", () => {
  it("gives the same list for the same input, whatever the order the candidates arrive in", () => {
    const people = ["a", "b", "c", "d"].map((id) => person(id, { level: "senior" }));
    const first = rankOwners(input(people));
    expect(rankOwners(input([...people].reverse()))).toEqual(first);
    expect(rankOwners(input(people))).toEqual(first);
  });

  it("keeps a partner who is within capacity on a routine request, below the levels that fit it", () => {
    const result = rankOwners(
      input(
        [person("p", { level: "partner", load: "within" }), person("j", { level: "junior", load: "within" }), person("a", { level: "apprentice", load: "within" })],
        { complexity: "routine" },
      ),
    );
    expect(ids(result).slice(0, 2).sort()).toEqual(["a", "j"]);
    expect(ids(result)[2]).toBe("p");
  });

  it("takes the partner out of a routine request only when they are near their capacity", () => {
    const result = rankOwners(input([person("p", { level: "partner", load: "near" }), person("j", { level: "junior" })], { complexity: "routine" }));
    expect(ids(result)).toEqual(["j"]);
  });

  it("puts a person who is within capacity ahead of one who is near it, all else equal", () => {
    const result = rankOwners(input([person("n", { level: "senior", load: "near" }), person("w", { level: "senior", load: "within" })]));
    expect(ids(result)).toEqual(["w", "n"]);
  });

  it("lets history break a tie after level, practice area and load, never before", () => {
    const result = rankOwners(
      input([person("h", { level: "junior", history: 5, load: "near" }), person("w", { level: "senior", load: "within" })], { complexity: "standard" }),
    );
    expect(ids(result)[0]).toBe("w");
    const tied = rankOwners(input([person("x", { level: "senior", history: 0 }), person("y", { level: "senior", history: 2 })]));
    expect(ids(tied)[0]).toBe("y");
  });

  it("says what is missing instead of filling it", () => {
    const [only] = rankOwners(input([person("a")], { practice: "mercantil" })).options;
    expect(only.reasons.map((reason) => reason.code)).toEqual(["practice_no_data", "load_no_data"]);
  });

  it("returns an empty list when nobody is eligible", () => {
    expect(rankOwners(input([person("a", { level: "apprentice" })], { urgency: "urgent" })).options).toEqual([]);
  });
});

describe("trainingRoute", () => {
  const pupil = (user_id: string, over: Partial<TrainingCandidate> = {}): TrainingCandidate => ({
    user_id,
    label: user_id,
    stage: "pasante",
    mentor: { user_id: "m", label: "mentor", onMatter: true },
    ...over,
  });
  const route = (candidates: TrainingCandidate[], over: Partial<TrainingRouteInput> = {}): TrainingRouteInput => ({
    requestId: "r1",
    formative: true,
    complexity: "routine",
    urgency: "normal",
    canAddMember: false,
    candidates,
    ...over,
  });
  const who = (input: TrainingRouteInput) => trainingRoute(input).map((option) => option.user_id);

  it("offers a pupil with their stage and mentor when the type is marked, the request is routine and not urgent", () => {
    expect(trainingRoute(route([pupil("a")]))).toEqual([
      { user_id: "a", user_label: "a", stage: "pasante", mentor_user_id: "m", mentor_label: "mentor", mentor_on_matter: true },
    ]);
    expect(who(route([pupil("a", { stage: "junior" })], { urgency: "low" }))).toEqual(["a"]);
  });

  it("offers nothing when the firm did not mark the type", () => {
    expect(who(route([pupil("a")], { formative: false }))).toEqual([]);
  });

  it.each(["standard", "complex"] as const)("offers nothing for a %s request", (complexity) => {
    expect(who(route([pupil("a")], { complexity }))).toEqual([]);
  });

  it("offers nothing for an urgent request or when the urgency is not known", () => {
    expect(who(route([pupil("a")], { urgency: "urgent" }))).toEqual([]);
    expect(who(route([pupil("a")], { urgency: null }))).toEqual([]);
  });

  it("skips a person with no stage for this practice area and a pupil with no mentor", () => {
    expect(who(route([pupil("a", { stage: null }), pupil("b", { mentor: null }), pupil("c")]))).toEqual(["c"]);
  });

  it("skips a pupil whose mentor is not on the matter unless the reader may add the mentor", () => {
    const away = pupil("a", { mentor: { user_id: "m", label: "mentor", onMatter: false } });
    expect(who(route([away]))).toEqual([]);
    expect(trainingRoute(route([away], { canAddMember: true }))[0]).toMatchObject({ user_id: "a", mentor_user_id: "m", mentor_on_matter: false });
  });

  it("lists at most three, in the same order every time and whatever order they arrive in", () => {
    const people = ["a", "b", "c", "d", "e"].map((id) => pupil(id));
    const first = who(route(people));
    expect(first).toHaveLength(3);
    expect(who(route([...people].reverse()))).toEqual(first);
  });
});
