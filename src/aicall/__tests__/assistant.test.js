import { describe, expect, it } from "vitest";
import { ASSISTANT_TOOL_NAMES, assistantInstruction, openingTurn, voiceSetup } from "../../../supabase/functions/_shared/voiceCore.js";

describe("support assistant call", () => {
  it("gives the assistant its action tools, reminder calls keep only finish_call", () => {
    const a = voiceSetup({ kind: "assistant", language: "bn" }, "m");
    const names = (a.setup || a).tools[0].functionDeclarations.map((t) => t.name);
    expect(names).toContain("finish_call");
    for (const n of ["mark_prayer", "create_reminder", "delete_reminder", "schedule_callback", "send_admin_request"]) expect(names).toContain(n);
    const t = voiceSetup({ kind: "task", title: "x" }, "m");
    expect((t.setup || t).tools[0].functionDeclarations.map((x) => x.name)).toEqual(["finish_call"]);
    expect(ASSISTANT_TOOL_NAMES).not.toContain("finish_call");
  });
  it("Bengali rules: honest done, ask before delete, polite greeting", () => {
    const s = assistantInstruction({ kind: "assistant", language: "bn", now_local: "10 Dec 2026, 8:00 AM" });
    expect(s).toMatch(/done: true/);
    expect(s).toMatch(/confirmed = true/);
    expect(s).toMatch(/আসসালামু আলাইকুম/);
    expect(openingTurn({ kind: "assistant", language: "bn" })).toMatch(/সাহায্য/);
    expect(assistantInstruction({ kind: "assistant", origin: "callback", purpose: "পড়া" })).toMatch(/call back/);
  });
});
