import { describe, expect, it } from "vitest";
import {
  authorizationExpiresAt,
  derivePeople,
  type PersonEvent,
} from "../modules/client-library/client-library.people.shared";

// What counts is worked out from the insert-only record and a moment (docs/client-library.md).
const at = (iso: string) => new Date(iso);
let seq = 0;
const event = (person: string, action: PersonEvent["action"], created_at: string, by = "u1"): PersonEvent => ({
  id: `e${++seq}`,
  seq,
  matter_id: "m1",
  person_id: person,
  action,
  person_name: action === "added" ? `Persona ${person}` : null,
  role_title: action === "added" ? "Directora" : null,
  phone_hashes: action === "added" ? ["a".repeat(32)] : null,
  phone_last4: action === "added" ? "5678" : null,
  person_email: null,
  actor_user_id: by,
  created_at,
});

describe("when an authorization ends", () => {
  it("is the same moment 12 months later", () => {
    expect(authorizationExpiresAt(at("2026-12-12T15:30:00.000Z")).toISOString()).toBe("2027-12-12T15:30:00.000Z");
    expect(authorizationExpiresAt(at("2026-01-31T00:00:00.000Z")).toISOString()).toBe("2027-01-31T00:00:00.000Z");
  });
  it("answers 28 February for 29 February, never the first of March", () => {
    expect(authorizationExpiresAt(at("2028-02-29T10:00:00.000Z")).toISOString()).toBe("2029-02-28T10:00:00.000Z");
  });
});

describe("who counts at a moment", () => {
  it("a person counts from being added until 12 months later, and not at that instant", () => {
    const events = [event("p1", "added", "2026-12-12T10:00:00.000Z")];
    const [person] = derivePeople(events, at("2027-12-12T09:59:59.999Z"));
    expect(person).toMatchObject({ active: true, last4: "5678", roleTitle: "Directora" });
    expect(derivePeople(events, at("2027-12-12T10:00:00.000Z"))[0]!.active).toBe(false);
    expect(derivePeople(events, at("2030-01-01T00:00:00.000Z"))[0]!.active).toBe(false);
  });

  it("an expired person is still listed, so a lawyer can reconfirm them", () => {
    expect(derivePeople([event("p1", "added", "2025-01-01T00:00:00.000Z")], at("2026-12-12T00:00:00.000Z"))).toHaveLength(1);
  });

  it("a reconfirmation restarts the 12 months, from when it was made, and names who made it", () => {
    const events = [event("p1", "added", "2026-01-01T00:00:00.000Z", "ana"), event("p1", "reconfirmed", "2026-12-01T00:00:00.000Z", "beto")];
    const [person] = derivePeople(events, at("2027-06-01T00:00:00.000Z"));
    expect(person).toMatchObject({ active: true, addedBy: "ana", confirmedBy: "beto" });
    expect(person!.expiresAt.toISOString()).toBe("2027-12-01T00:00:00.000Z");
    expect(person!.addedAt.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("a reconfirmation after expiry brings the person back", () => {
    const events = [event("p1", "added", "2025-01-01T00:00:00.000Z"), event("p1", "reconfirmed", "2026-12-12T00:00:00.000Z")];
    expect(derivePeople(events, at("2026-12-12T00:00:01.000Z"))[0]!.active).toBe(true);
  });

  it("a removed person is not listed and a later reconfirmation does not bring them back", () => {
    const events = [event("p1", "added", "2026-12-01T00:00:00.000Z"), event("p1", "removed", "2026-12-02T00:00:00.000Z"), event("p1", "reconfirmed", "2026-12-03T00:00:00.000Z")];
    expect(derivePeople(events, at("2026-12-04T00:00:00.000Z"))).toEqual([]);
  });

  it("people are independent, oldest first, and an event of a person never added is ignored", () => {
    const events = [
      event("p2", "added", "2026-12-01T00:00:00.000Z"),
      event("p1", "added", "2026-12-02T00:00:00.000Z"),
      event("p2", "removed", "2026-12-03T00:00:00.000Z"),
      event("ghost", "reconfirmed", "2026-12-03T00:00:00.000Z"),
    ];
    expect(derivePeople(events, at("2026-12-04T00:00:00.000Z")).map((person) => person.personId)).toEqual(["p1"]);
  });

  it("is the same whatever order the rows arrive in", () => {
    const events = [event("p1", "added", "2026-01-01T00:00:00.000Z"), event("p1", "removed", "2026-02-01T00:00:00.000Z")];
    expect(derivePeople([...events].reverse(), at("2026-03-01T00:00:00.000Z"))).toEqual([]);
  });
});
