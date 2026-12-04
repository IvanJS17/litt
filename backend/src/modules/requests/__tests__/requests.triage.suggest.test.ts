import { describe, expect, it } from "vitest";
import { rankOwners, type OwnerCandidate, type RankInput } from "../requests.triage.suggest";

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
