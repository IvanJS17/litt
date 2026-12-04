import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { MatterRequestAssignee } from "@mike/contracts";
import { AssigneeFields } from "./requestFields";

const person = (over: Partial<MatterRequestAssignee>): MatterRequestAssignee => ({
  user_id: "u-1",
  display_name: "Elena Editora",
  email: "elena@firm.test",
  role: "editor",
  suggested_level: null,
  ...over,
});

describe("AssigneeFields", () => {
  it("names whether each candidate is within or near capacity, and nothing else about their load", () => {
    render(
      <AssigneeFields
        idPrefix="x"
        userId=""
        level=""
        onChange={vi.fn()}
        assignees={[
          person({ load_status: "near" }),
          person({ user_id: "u-2", display_name: "Omar", load_status: "within" }),
          person({ user_id: "u-3", display_name: "Pía", load_status: null }),
          person({ user_id: "u-4", display_name: "Raúl" }),
        ]}
      />,
    );
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(expect.arrayContaining(["Elena Editora (Near capacity)", "Omar (Within capacity)", "Pía", "Raúl"]));
    expect(options.join(" ")).not.toMatch(/\d/);
  });
});
