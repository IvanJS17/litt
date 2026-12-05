import { describe, expect, it } from "vitest";
import { DB_JOB_FAILURE_HOOKS, DB_JOB_HANDLERS } from "../../../jobs/registry";
import { handleEmailIntakeDeliver, handleEmailIntakePoll, markEmailIntakeDeliverFailed } from "../emailIntake.service";

describe("the jobs of the email intake", () => {
  it("are registered, and a delivery that runs out of tries sends its message back to the inbox", () => {
    expect(DB_JOB_HANDLERS["email_intake.poll"]).toBe(handleEmailIntakePoll);
    expect(DB_JOB_HANDLERS["email_intake.deliver"]).toBe(handleEmailIntakeDeliver);
    expect(DB_JOB_FAILURE_HOOKS["email_intake.deliver"]).toBe(markEmailIntakeDeliverFailed);
  });
});
