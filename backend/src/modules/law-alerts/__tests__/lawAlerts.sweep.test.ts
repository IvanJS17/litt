import { describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";
import type { Classify } from "../lawAlerts.classify";
import type { DofNotice } from "../lawAlerts.shared";
import type { AlertInsert, EnabledSetting, Standing, SweepRecord, SweepStore } from "../lawAlerts.store";
import { runLawAlertSweep, sweepSince } from "../lawAlerts.sweep";
import type { fetchDofNotices } from "../lawAlerts.dofNotices";

// The sweep's rules, with a memory store and fakes for the three outside
// things it asks (ContextLex MX, its coverage list and Jev). Nothing reaches a
// real service. What the real database does with these rows is tested in
// lawAlerts.sweep.supabase.test.ts and lawAlerts.sweepSchema.postgres.test.ts.

const ORG = "org-1";
const ANA = "ana"; // titular of m1 and m2
const BETO = "beto"; // titular of m3
const M1 = "m1";
const M2 = "m2";
const M3 = "m3";
const db = {} as Db;

const notice = (key: string, published: string, over: Partial<DofNotice> = {}): DofNotice => ({
  event_key: key,
  title: `Decreto ${key}`,
  published_at: published,
  effective_from: null,
  effective_rule: null,
  status: "detected",
  work: null,
  official_title: null,
  notice_url: `https://www.dof.gob.mx/${key}`,
  official: true,
  ...over,
});

function memory(over: { settings?: EnabledSetting[]; standing?: Record<string, Standing>; profiles?: Record<string, { giro: string; materias: string[] } | null>; lastOk?: Record<string, string> } = {}) {
  const settings = over.settings ?? [
    { matterId: M1, projectId: "p1", titularUserId: ANA, sinceDate: "2026-12-08" },
    { matterId: M2, projectId: "p2", titularUserId: ANA, sinceDate: "2026-12-09" },
    { matterId: M3, projectId: "p3", titularUserId: BETO, sinceDate: "2026-12-08" },
  ];
  const profile = { giro: "distribución de herramienta", materias: ["fiscal", "mercantil"] };
  const state = {
    notices: new Map<string, string>(), // event_key -> id
    alerts: [] as AlertInsert[],
    sweeps: [] as SweepRecord[],
  };
  const store: SweepStore = {
    enabledSettings: async () => settings,
    profiles: async (ids) => new Map(ids.map((id) => [id, over.profiles && id in over.profiles ? over.profiles[id] : profile])),
    standing: async (_org, ids) => new Map(ids.map((id) => [id, over.standing?.[id] ?? "ok"] as const)),
    lastOkDay: async (_org, userId) => {
      const own = state.sweeps.filter((s) => s.userId === userId && s.failureCode === null).map((s) => s.sweepDay).sort();
      return own[own.length - 1] ?? over.lastOk?.[userId] ?? null;
    },
    recordSweep: async (record) => void state.sweeps.push(record),
    storeNotices: async (_org, notices) => {
      for (const n of notices) if (!state.notices.has(n.event_key)) state.notices.set(n.event_key, `id-${n.event_key}`);
      return new Map(notices.map((n) => [n.event_key, state.notices.get(n.event_key)!]));
    },
    existingPairs: async () => new Set(state.alerts.map((a) => `${a.noticeId}:${a.matterId}`)),
    insertAlert: async (alert) => {
      if (state.alerts.some((a) => a.noticeId === alert.noticeId && a.matterId === alert.matterId)) return "exists";
      state.alerts.push(alert);
      return "created";
    },
  };
  return { store, state };
}

type Page = { notices: DofNotice[]; has_more?: boolean } | { fail: "no_connection" | "quota" | "service_down" };
function fetcher(pages: Record<string, Page[]>) {
  const calls: { userId: string; since: string; offset: number; limit: number }[] = [];
  const fetchNotices = (async (input: { userId: string; since: string; offset?: number; limit?: number }) => {
    calls.push({ userId: input.userId, since: input.since, offset: input.offset ?? 0, limit: input.limit ?? 100 });
    const own = pages[input.userId] ?? [{ notices: [] }];
    const page = own[Math.floor((input.offset ?? 0) / 100)] ?? { notices: [] };
    const query = { since: input.since, limit: input.limit ?? 100, offset: input.offset ?? 0, work: null, status: null };
    if ("fail" in page)
      return { ok: true, data: { status: "failed", run_id: "r", query, code: page.fail, label: "not_connected" } };
    return { ok: true, data: { status: "ok", run_id: "r", query, total: page.notices.length, has_more: page.has_more ?? false, notices: page.notices } };
  }) as unknown as typeof fetchDofNotices;
  return { fetchNotices, calls };
}

const answer = (value: Awaited<ReturnType<Classify>>): Classify => async () => value;
const now = () => new Date("2026-12-10T14:30:00Z"); // 08:30 in Mexico City

describe("the daily sweep", () => {
  it("fetches ONCE per titular and shares the notices among that titular's igualas", async () => {
    const { store, state } = memory();
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09")] }], [BETO]: [{ notices: [] }] });
    const summary = await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("tal_vez"), lookupMateria: async () => null, now });
    expect(f.calls.map((c) => c.userId).sort()).toEqual([ANA, BETO]);
    // The notice came out on 12-09: m1 (since 12-08) and m2 (since 12-09) both get it.
    expect(state.alerts.map((a) => a.matterId).sort()).toEqual([M1, M2]);
    expect(summary.titulars).toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: ANA, status: "ok", matters: 2, notices: 1, alertsCreated: 2 })]),
    );
  });

  it("never uses another member's connection: each fetch is made as the iguala's own titular", async () => {
    const { store } = memory();
    const f = fetcher({ [ANA]: [{ fail: "no_connection" }], [BETO]: [{ notices: [notice("b", "2026-12-09")] }] });
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("no"), lookupMateria: async () => null, now });
    // Ana's connection is missing; Beto's is available but is never borrowed for Ana's igualas.
    expect(f.calls.filter((c) => c.userId === ANA)).toHaveLength(1);
    expect(f.calls.filter((c) => c.userId === BETO)).toHaveLength(1);
    expect(new Set(f.calls.map((c) => c.userId))).toEqual(new Set([ANA, BETO]));
  });

  it("a repeated sweep creates no second alert and asks Jev nothing new", async () => {
    const { store, state } = memory();
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09")] }] });
    const classify = vi.fn(answer("probablemente"));
    const deps = { store, fetchNotices: f.fetchNotices, classify, lookupMateria: async () => null, now };
    await runLawAlertSweep(db, ORG, deps);
    const first = state.alerts.length;
    const jevCalls = classify.mock.calls.length;
    await runLawAlertSweep(db, ORG, deps);
    await runLawAlertSweep(db, ORG, deps);
    expect(state.alerts).toHaveLength(first);
    expect(classify.mock.calls.length).toBe(jevCalls);
  });

  it("respects since_date: a notice published before the radar was turned on makes no alert (no backfill)", async () => {
    const { store, state } = memory();
    const f = fetcher({
      [ANA]: [{ notices: [notice("old", "2026-12-07"), notice("edge", "2026-12-09"), notice("new", "2026-12-10")] }],
    });
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("tal_vez"), lookupMateria: async () => null, now });
    const byMatter = (matter: string) => state.alerts.filter((a) => a.matterId === matter).map((a) => a.noticeId).sort();
    expect(byMatter(M1)).toEqual(["id-edge", "id-new"]); // m1 since 12-08: not "old" (12-07)
    expect(byMatter(M2)).toEqual(["id-edge", "id-new"]); // m2 since 12-09
    // ...but the notice itself was stored for the firm.
    expect(state.notices.has("old")).toBe(true);
  });

  it("asks ContextLex MX since the iguala's day the first time and since the day before the last good sweep after that", async () => {
    expect(sweepSince(["2026-12-09", "2026-12-08"], null)).toBe("2026-12-08");
    expect(sweepSince(["2026-12-01"], "2026-12-09")).toBe("2026-12-08");
    // never earlier than the iguala's own day
    expect(sweepSince(["2026-12-09"], "2026-12-09")).toBe("2026-12-09");
    const { store } = memory({ lastOk: { [ANA]: "2026-12-09" } });
    const f = fetcher({});
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("no"), lookupMateria: async () => null, now });
    expect(f.calls.find((c) => c.userId === ANA)!.since).toBe("2026-12-08");
    expect(f.calls.find((c) => c.userId === BETO)!.since).toBe("2026-12-08");
  });

  it("reads further pages up to a bound, and a longer list is a failure, never a silent cut", async () => {
    const full = (n: number) => ({ notices: [notice(`k${n}`, "2026-12-09")], has_more: true });
    const many = Array.from({ length: 25 }, (_, n) => full(n));
    const { store, state } = memory();
    const f = fetcher({ [ANA]: many });
    const summary = await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("no"), lookupMateria: async () => null, now });
    expect(f.calls.filter((c) => c.userId === ANA)).toHaveLength(20);
    expect(f.calls.every((c) => c.limit === 100)).toBe(true);
    expect(summary.titulars.find((t) => t.userId === ANA)).toMatchObject({ status: "failed", code: "too_many_notices" });
    expect(state.alerts.filter((a) => [M1, M2].includes(a.matterId))).toEqual([]);
    expect(state.sweeps.find((s) => s.userId === ANA)).toMatchObject({ failureCode: "too_many_notices", pages: 20 });
  });

  it("two pages: notices of both are stored once", async () => {
    const { store, state } = memory();
    const f = fetcher({ [ANA]: [{ notices: [notice("p1", "2026-12-09")], has_more: true }, { notices: [notice("p2", "2026-12-09"), notice("p1", "2026-12-09")] }] });
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("no"), lookupMateria: async () => null, now });
    expect(f.calls.filter((c) => c.userId === ANA).map((c) => c.offset)).toEqual([0, 100]);
    expect([...state.notices.keys()].sort()).toEqual(["p1", "p2"]);
  });
});

describe("failures are shown, never read as «no changes»", () => {
  it("a failed fetch records a failed sweep for that titular only and creates nothing", async () => {
    const { store, state } = memory();
    const f = fetcher({ [ANA]: [{ fail: "quota" }], [BETO]: [{ notices: [notice("b", "2026-12-09")] }] });
    const summary = await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("tal_vez"), lookupMateria: async () => null, now });
    expect(summary.titulars.find((t) => t.userId === ANA)).toMatchObject({ status: "failed", code: "quota", matters: 2 });
    expect(state.sweeps.find((s) => s.userId === ANA)).toMatchObject({ failureCode: "quota", noticesCount: 0 });
    expect(state.sweeps.find((s) => s.userId === BETO)).toMatchObject({ failureCode: null, noticesCount: 1 });
    // Only Beto's iguala has an alert.
    expect(state.alerts.map((a) => a.matterId)).toEqual([M3]);
    // The failed day is not a good day: the next sweep still asks since the iguala's day.
    expect(await store.lastOkDay(ORG, ANA)).toBeNull();
  });

  it("a run that could not be recorded fails the sweep as not_recorded", async () => {
    const { store, state } = memory();
    const notRecorded = (async () => ({ ok: false, error: { kind: "unavailable" } })) as unknown as typeof fetchDofNotices;
    await runLawAlertSweep(db, ORG, { store, fetchNotices: notRecorded, classify: answer("no"), lookupMateria: async () => null, now });
    expect(state.sweeps.every((s) => s.failureCode === "not_recorded")).toBe(true);
    expect(state.alerts).toEqual([]);
  });

  it("an unexpected error makes the job fail (it will run again) instead of passing for «nothing new»", async () => {
    const { store } = memory();
    store.storeNotices = async () => {
      throw new Error("database down");
    };
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09")] }] });
    await expect(
      runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("no"), lookupMateria: async () => null, now }),
    ).rejects.toThrow();
  });
});

describe("a titular who can no longer review", () => {
  it.each([["not_member"], ["training"]] as const)("(%s) is not asked at all and their igualas are paused", async (reason) => {
    const { store, state } = memory({ standing: { [ANA]: reason } });
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09")] }], [BETO]: [{ notices: [] }] });
    const summary = await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("no"), lookupMateria: async () => null, now });
    expect(f.calls.map((c) => c.userId)).toEqual([BETO]);
    expect(summary.titulars.find((t) => t.userId === ANA)).toEqual({ userId: ANA, status: "paused", reason, matters: 2 });
    expect(state.sweeps.find((s) => s.userId === ANA)).toBeUndefined();
    expect(state.alerts).toEqual([]);
  });

  it("an iguala without giro and materias does not run", async () => {
    const { store, state } = memory({ profiles: { [M1]: null, [M2]: null } });
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09")] }], [BETO]: [{ notices: [] }] });
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("no"), lookupMateria: async () => null, now });
    expect(f.calls.map((c) => c.userId)).toEqual([BETO]);
    expect(state.alerts).toEqual([]);
  });
});

describe("the materia tag", () => {
  it("marks a notice outside the client's materias and KEEPS it, classified like any other", async () => {
    const { store, state } = memory();
    const lookup = vi.fn(async () => "penal" as const);
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09", { work: "/akn/mx/act/ley/2000-01-01/cp", official_title: "Código Penal" })] }] });
    const classify = vi.fn(answer("tal_vez"));
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify, lookupMateria: lookup, now });
    expect(state.alerts.filter((a) => a.matterId === M1)).toEqual([
      expect.objectContaining({ materia: "penal", outsideMaterias: true, classification: "tal_vez" }),
    ]);
    expect(classify).toHaveBeenCalled();
  });

  it("is inside when the client ticked it; no tag (and not outside) when the law has no materia or the notice no law", async () => {
    const { store, state } = memory();
    const f = fetcher({
      [ANA]: [{ notices: [
        notice("in", "2026-12-09", { work: "w-fiscal" }),
        notice("none", "2026-12-09", { work: "w-unknown" }),
        notice("nolaw", "2026-12-09"),
      ] }],
    });
    const lookup = vi.fn(async ({ notice: n }: { notice: DofNotice; userId: string }) => (n.work === "w-fiscal" ? ("fiscal" as const) : null));
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("no"), lookupMateria: lookup as never, now });
    const of = (key: string) => state.alerts.find((a) => a.matterId === M1 && a.noticeId === `id-${key}`)!;
    expect(of("in")).toMatchObject({ materia: "fiscal", outsideMaterias: false });
    expect(of("none")).toMatchObject({ materia: null, outsideMaterias: false });
    expect(of("nolaw")).toMatchObject({ materia: null, outsideMaterias: false });
    // The lookup runs once per law per titular, and never for a notice with no law.
    expect(lookup.mock.calls.map(([x]) => x.notice.work).sort()).toEqual(["w-fiscal", "w-unknown"]);
    // The lookup is made with the titular's connection.
    expect(lookup.mock.calls.every(([x]) => x.userId === ANA)).toBe(true);
  });
});

describe("Jev", () => {
  it("is asked once per (notice × iguala), as the titular, with the iguala's giro and materias", async () => {
    const { store } = memory();
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09")] }] });
    const classify = vi.fn(answer("probablemente"));
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify, lookupMateria: async () => null, now });
    expect(classify).toHaveBeenCalledTimes(2);
    const [, who, input] = classify.mock.calls[0] as unknown as [unknown, Record<string, string>, Record<string, unknown>];
    expect(who).toMatchObject({ userId: ANA, orgId: ORG });
    expect(input).toMatchObject({ title: "Decreto a", publishedAt: "2026-12-09", giro: "distribución de herramienta", materias: ["fiscal", "mercantil"] });
  });

  it("stores the alerts unclassified when Jev gives nothing usable, and still stores them", async () => {
    const { store, state } = memory();
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09")] }] });
    const summary = await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("unclassified"), lookupMateria: async () => null, now });
    expect(state.alerts.map((a) => a.classification)).toEqual(["unclassified", "unclassified"]);
    expect(summary.titulars.find((t) => t.userId === ANA)).toMatchObject({ status: "ok", alertsCreated: 2 });
  });

  it("stops asking Jev past its bound; the rest are stored unclassified, not dropped", async () => {
    const { store, state } = memory({ settings: [{ matterId: M1, projectId: "p1", titularUserId: ANA, sinceDate: "2026-12-01" }] });
    const notices = Array.from({ length: 320 }, (_, n) => notice(`n${n}`, "2026-12-09"));
    const f = fetcher({ [ANA]: [{ notices: notices.slice(0, 100), has_more: true }, { notices: notices.slice(100, 200), has_more: true }, { notices: notices.slice(200, 300), has_more: true }, { notices: notices.slice(300) }] });
    const classify = vi.fn(answer("tal_vez"));
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify, lookupMateria: async () => null, now });
    expect(classify).toHaveBeenCalledTimes(300);
    expect(state.alerts).toHaveLength(320);
    expect(state.alerts.filter((a) => a.classification === "unclassified")).toHaveLength(20);
  });
  it("the bound on Jev is per sweep of the firm, not per titular", async () => {
    const { store, state } = memory({
      settings: [
        { matterId: M1, projectId: "p1", titularUserId: ANA, sinceDate: "2026-12-01" },
        { matterId: M3, projectId: "p3", titularUserId: BETO, sinceDate: "2026-12-01" },
      ],
    });
    const own = (tag: string) => Array.from({ length: 200 }, (_, n) => notice(`${tag}${n}`, "2026-12-09"));
    const page = (list: DofNotice[], from: number) => ({ notices: list.slice(from, from + 100), has_more: from + 100 < list.length });
    const [a, b] = [own("a"), own("b")];
    const f = fetcher({ [ANA]: [page(a, 0), page(a, 100)], [BETO]: [page(b, 0), page(b, 100)] });
    const classify = vi.fn(answer("tal_vez"));
    await runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify, lookupMateria: async () => null, now });
    // 400 pairs in all: 300 go to Jev, the other 100 are stored unclassified and none is dropped.
    expect(classify).toHaveBeenCalledTimes(300);
    expect(state.alerts).toHaveLength(400);
    expect(state.alerts.filter((alert) => alert.classification === "unclassified")).toHaveLength(100);
  });

  it("an unexpected error leaves a failed sweep row for the titular, so the status says «sin revisar»", async () => {
    const { store, state } = memory({ settings: [{ matterId: M1, projectId: "p1", titularUserId: ANA, sinceDate: "2026-12-08" }] });
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09")] }] });
    store.insertAlert = async () => {
      throw new Error("database went away");
    };
    await expect(
      runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("tal_vez"), lookupMateria: async () => null, now }),
    ).rejects.toThrow();
    expect(state.sweeps).toHaveLength(1);
    expect(state.sweeps[0]).toMatchObject({ orgId: ORG, userId: ANA, sweepDay: "2026-12-10", failureCode: "internal", querySince: "2026-12-08" });
  });

  it("a failed record of that failure does not hide the first error", async () => {
    const { store } = memory({ settings: [{ matterId: M1, projectId: "p1", titularUserId: ANA, sinceDate: "2026-12-08" }] });
    const f = fetcher({ [ANA]: [{ notices: [notice("a", "2026-12-09")] }] });
    store.insertAlert = async () => {
      throw new Error("first");
    };
    store.recordSweep = async () => {
      throw new Error("second");
    };
    await expect(
      runLawAlertSweep(db, ORG, { store, fetchNotices: f.fetchNotices, classify: answer("tal_vez"), lookupMateria: async () => null, now }),
    ).rejects.toThrow(AggregateError);
  });
});
