import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const report = vi.hoisted(() => ({ reportError: vi.fn(), flushReports: vi.fn(async () => {}) }));
vi.mock("../observability/report", () => report);

import {
  createShutdown,
  installUnexpectedErrorHandlers,
  type LifecycleEffects,
} from "../processLifecycle";

function fakeEffects() {
  return {
    logError: vi.fn<LifecycleEffects["logError"]>(),
    logInfo: vi.fn<LifecycleEffects["logInfo"]>(),
    exit: vi.fn<LifecycleEffects["exit"]>(),
  } satisfies LifecycleEffects;
}

beforeEach(() => {
  vi.useFakeTimers();
  report.reportError.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("installUnexpectedErrorHandlers", () => {
  it("reports the original error and exits non-zero after the stop step", async () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    const stop = vi.fn(async () => {});
    installUnexpectedErrorHandlers({ stop, effects, target });

    const failure = new Error("boom");
    target.emit("uncaughtException", failure);

    expect(report.reportError).toHaveBeenCalledWith(
      failure,
      expect.objectContaining({ level: "fatal" }),
    );
    // The report line is sanitized; the local log keeps the error itself.
    expect(effects.logError).toHaveBeenCalledWith(expect.any(String), failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(stop).toHaveBeenCalledOnce();
    expect(effects.exit).toHaveBeenCalledWith(1);
  });

  it("flushes the queued reports before the process exits", async () => {
    const order: string[] = [];
    report.flushReports.mockImplementationOnce(async () => {
      order.push("flush");
    });
    const target = new EventEmitter();
    const effects = fakeEffects();
    effects.exit.mockImplementation((code) => {
      order.push(`exit ${code}`);
    });
    installUnexpectedErrorHandlers({ effects, target, stop: async () => {} });
    target.emit("uncaughtException", new Error("boom"));
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["flush", "exit 1"]);
  });

  it("treats an unhandled rejection the same way, with its reason", async () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    installUnexpectedErrorHandlers({ stop: async () => {}, effects, target });

    const reason = new Error("rejected");
    target.emit("unhandledRejection", reason, Promise.resolve());

    expect(report.reportError).toHaveBeenCalledWith(
      reason,
      expect.objectContaining({ level: "fatal" }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(effects.exit).toHaveBeenCalledWith(1);
  });

  it("exits at the deadline when the stop step never finishes, and only once", async () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    installUnexpectedErrorHandlers({
      stop: () => new Promise<void>(() => {}),
      effects,
      target,
      deadlineMs: 2_000,
    });

    target.emit("uncaughtException", new Error("first"));
    target.emit("uncaughtException", new Error("second"));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(effects.exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(effects.exit).toHaveBeenCalledTimes(1);
    expect(effects.exit).toHaveBeenCalledWith(1);
  });
});

describe("a second event while the process winds down", () => {
  it("writes a second unexpected error to the log once, without a second wind-down", async () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    let finish: () => void = () => {};
    const stop = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    installUnexpectedErrorHandlers({ stop, effects, target });

    const first = new Error("first");
    const second = new Error("second");
    const third = new Error("third");
    target.emit("uncaughtException", first);
    target.emit("uncaughtException", second);
    target.emit("unhandledRejection", third);

    const logged = effects.logError.mock.calls.map((call) => call[1]);
    expect(logged.filter((value) => value === first)).toHaveLength(1);
    expect(logged.filter((value) => value === second)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(stop).toHaveBeenCalledOnce();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(effects.exit).toHaveBeenCalledTimes(1);
    expect(effects.exit).toHaveBeenCalledWith(1);
  });

  it("does not take the same error, arriving again as a rejection, for a further one", () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    installUnexpectedErrorHandlers({ stop: () => new Promise<void>(() => {}), effects, target });

    const first = new Error("first");
    const second = new Error("second");
    target.emit("uncaughtException", first);
    target.emit("unhandledRejection", first, Promise.resolve());
    target.emit("uncaughtException", second);

    expect(effects.logError.mock.calls.map((call) => call[1])).toEqual([first, second]);
  });

  it("keeps exit code 1 when a termination signal arrives during the wind-down", async () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    let finish: () => void = () => {};
    installUnexpectedErrorHandlers({
      stop: () => new Promise<void>((resolve) => (finish = resolve)),
      effects,
      target,
    });
    const shutdown = createShutdown({
      closeServer: async () => {},
      stopBackgroundWork: async () => {},
      effects,
    });

    target.emit("uncaughtException", new Error("crash"));
    await shutdown("SIGTERM");
    await vi.advanceTimersByTimeAsync(0);
    expect(effects.exit).not.toHaveBeenCalledWith(0);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(effects.exit).toHaveBeenCalledTimes(1);
    expect(effects.exit).toHaveBeenCalledWith(1);
  });

  it("keeps exit code 1 when the error arrives while a signal's shutdown is running", async () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    let closed: () => void = () => {};
    installUnexpectedErrorHandlers({ stop: async () => {}, effects, target });
    const shutdown = createShutdown({
      closeServer: () => new Promise<void>((resolve) => (closed = resolve)),
      stopBackgroundWork: async () => {},
      effects,
    });

    const running = shutdown("SIGTERM");
    target.emit("uncaughtException", new Error("crash"));
    closed();
    await running;
    await vi.advanceTimersByTimeAsync(0);
    expect(effects.exit).not.toHaveBeenCalledWith(0);
    expect(effects.exit).toHaveBeenCalledWith(1);
  });
});

describe("a rejection that is not an Error", () => {
  it("is logged by category and code, never with its fields", () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    installUnexpectedErrorHandlers({ stop: async () => {}, effects, target });
    const value = { code: "23505", details: "Key (email)=(ana@cliente.mx) already exists.", access_token: "private-token" };

    target.emit("unhandledRejection", value, Promise.resolve());
    target.emit("unhandledRejection", { ...value }, Promise.resolve());

    expect(effects.logError).toHaveBeenCalledTimes(2);
    expect(effects.logError).toHaveBeenCalledWith("[process] unexpected error", expect.objectContaining({ code: "23505" }));
    expect(JSON.stringify(effects.logError.mock.calls)).not.toMatch(/ana@cliente|private-token/);
  });
});
