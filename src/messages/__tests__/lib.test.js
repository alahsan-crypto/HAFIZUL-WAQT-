import { describe, expect, it } from "vitest";
import { initials, looksLikeMemberId, mergeMessages, normalizeMemberId, partnerName, seenUpTo, withDayBreaks } from "../lib";

describe("messenger helpers", () => {
  it("normalizes IDs like the database", () => {
    expect(normalizeMemberId(" hw-1002 ")).toBe("HW-001002");
    expect(normalizeMemberId("AA-001002")).toBe("HW-001002");
    expect(normalizeMemberId("1002")).toBe("HW-001002");
    expect(normalizeMemberId("১০০২")).toBe("HW-001002");
    expect(normalizeMemberId("HW-1234567")).toBe("HW-1234567");
    expect(looksLikeMemberId("abc")).toBe(false);
    expect(looksLikeMemberId("hw 12")).toBe(true);
  });
  it("merges realtime and own messages without duplicates, in order", () => {
    const a = { id: "a", created_at: "2026-12-01T10:00:00Z", body: "1" };
    const b = { id: "b", created_at: "2026-12-01T10:01:00Z", body: "2" };
    const out = mergeMessages([b], [a, { ...b, body: "" , deleted_at: "x" }]);
    expect(out.map((m) => m.id)).toEqual(["a", "b"]);
    expect(out[1].deleted_at).toBe("x");
  });
  it("adds day headings", () => {
    const now = new Date("2026-12-02T12:00:00");
    const rows = withDayBreaks([
      { id: "1", created_at: "2026-12-01T09:00:00" }, { id: "2", created_at: "2026-12-01T10:00:00" }, { id: "3", created_at: "2026-12-02T09:00:00" },
    ], "bn", now);
    expect(rows.map((r) => r.type)).toEqual(["day", "msg", "msg", "day", "msg"]);
    expect(rows[0].label).toBe("গতকাল");
    expect(rows[3].label).toBe("আজ");
  });
  it("seen ticks and names", () => {
    expect(seenUpTo("2026-12-01T10:00:00Z", { created_at: "2026-12-01T09:59:00Z" })).toBe(true);
    expect(seenUpTo(null, { created_at: "2026-12-01T09:59:00Z" })).toBe(false);
    expect(partnerName({ other_member_id: "HW-000001" })).toBe("HW-000001");
    expect(initials("Hafizul Islam")).toBe("HI");
  });
});
