import { describe, expect, it } from "vitest";
import {
  callLabel, fileKind, formatBytes, formatDuration, groupReactions, groupTick, initials, isMissedForMe, linkify, looksLikeMemberId,
  mergeMessages, normalizeMemberId, partnerName, pickAudioMime, prettyId, previewText, safeFileName, seenUpTo, tickState, withDayBreaks,
} from "../lib";

describe("customer IDs", () => {
  it("normalizes IDs like the database", () => {
    expect(normalizeMemberId("09000000001")).toBe("09000000001");
    expect(normalizeMemberId(" 090 0000 0001 ")).toBe("09000000001");
    expect(normalizeMemberId("9000000001")).toBe("09000000001");
    expect(normalizeMemberId("+8809000000001")).toBe("09000000001");
    expect(normalizeMemberId("০৯০০০০০০০০১")).toBe("09000000001");
    expect(normalizeMemberId("1")).toBe("09000000001");
    expect(normalizeMemberId(" hw-1002 ")).toBe("09000001002");
    expect(normalizeMemberId("AA-001002")).toBe("09000001002");
    expect(normalizeMemberId("১০০২")).toBe("09000001002");
    expect(looksLikeMemberId("abc")).toBe(false);
    expect(looksLikeMemberId("09000000000")).toBe(true);
    expect(prettyId("09000001002")).toBe("090 0000 1002");
  });
});

describe("messages", () => {
  it("merges realtime and own messages without duplicates, in order", () => {
    const a = { id: "a", created_at: "2026-12-01T10:00:00Z", body: "1" };
    const b = { id: "b", created_at: "2026-12-01T10:01:00Z", body: "2" };
    const out = mergeMessages([b], [a, { ...b, body: "", deleted_at: "x" }]);
    expect(out.map((m) => m.id)).toEqual(["a", "b"]);
    expect(out[1].deleted_at).toBe("x");
  });
  it("replaces the sending placeholder with the saved message", () => {
    const tmp = { id: "tmp-1", client_id: "c1", pending: true, created_at: "2026-12-01T10:00:00Z" };
    const saved = { id: "real", client_id: "c1", created_at: "2026-12-01T10:00:01Z" };
    expect(mergeMessages([tmp], [saved]).map((m) => m.id)).toEqual(["real"]);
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
  it("ticks: sent, delivered, read; groups need everyone", () => {
    const m = { created_at: "2026-12-01T10:00:00Z" };
    expect(tickState(m)).toBe("sent");
    expect(tickState(m, { deliveredAt: "2026-12-01T10:00:05Z" })).toBe("delivered");
    expect(tickState(m, { readAt: "2026-12-01T10:01:00Z" })).toBe("read");
    expect(tickState({ pending: true })).toBe("pending");
    const members = [{ user_id: "me" }, { user_id: "a", last_read_at: "2026-12-01T10:01:00Z" }, { user_id: "b", last_delivered_at: "2026-12-01T10:01:00Z" }];
    expect(groupTick(m, members, "me")).toBe("sent");
    members[2].last_read_at = "2026-12-01T10:02:00Z";
    expect(groupTick(m, members, "me")).toBe("read");
    expect(seenUpTo("2026-12-01T10:00:00Z", { created_at: "2026-12-01T09:59:00Z" })).toBe(true);
  });
  it("names, reactions, links and previews", () => {
    expect(partnerName({ other_member_id: "09000000001" })).toBe("09000000001");
    expect(partnerName({ title: "পড়ার গ্রুপ" })).toBe("পড়ার গ্রুপ");
    expect(initials("Hafizul Islam")).toBe("HI");
    expect(groupReactions([{ user_id: "a", emoji: "❤️" }, { user_id: "me", emoji: "❤️" }, { user_id: "b", emoji: "👍" }], "me"))
      .toEqual([{ emoji: "❤️", count: 2, mine: true }, { emoji: "👍", count: 1, mine: false }]);
    expect(linkify("see https://x.com/a now").map((p) => p.t)).toEqual(["text", "link", "text"]);
    expect(linkify("javascript:alert(1)").every((p) => p.t === "text")).toBe(true);
    expect(previewText("voice", "", "bn")).toBe("🎤 ভয়েস মেসেজ");
    expect(previewText("image", "দেখুন", "en")).toBe("📷 Photo: দেখুন");
  });
});

describe("media", () => {
  it("accepts safe files only and builds server-safe names", () => {
    expect(fileKind({ type: "image/jpeg" })).toBe("image");
    expect(fileKind({ type: "video/mp4" })).toBe("video");
    expect(fileKind({ type: "application/pdf" })).toBe("file");
    expect(fileKind({ type: "image/svg+xml" })).toBeNull();
    expect(fileKind({ type: "text/html" })).toBeNull();
    expect(fileKind({ type: "" })).toBeNull();
    expect(fileKind({ type: "", name: "notes.docx" })).toBe("file");
    expect(fileKind({ type: "", name: "page.html" })).toBeNull();
    const n = safeFileName("আমার ছবি (1).JPG", "abc");
    expect(n).toMatch(/^[A-Za-z0-9._-]{1,200}$/);
    expect(n.endsWith(".jpg")).toBe(true);
    expect(formatBytes(2 * 1048576, "en")).toBe("2.0 MB");
    expect(formatDuration(75, "en")).toBe("1:15");
    expect(pickAudioMime((t) => t === "audio/mp4")).toBe("audio/mp4");
    expect(pickAudioMime(() => false)).toBe("");
  });
});

describe("call log", () => {
  it("labels calls", () => {
    expect(callLabel({ outgoing: true, status: "ended", answered_at: "2026-12-01T10:00:00Z", ended_at: "2026-12-01T10:02:15Z" }, "en")).toBe("Outgoing · 2:15");
    expect(callLabel({ outgoing: true, status: "missed" }, "en")).toBe("No answer");
    expect(callLabel({ outgoing: false, status: "missed", my_status: "missed" }, "en")).toBe("Missed call");
    expect(isMissedForMe({ outgoing: false, status: "ended", my_status: "missed" })).toBe(true);
    expect(isMissedForMe({ outgoing: true, status: "missed" })).toBe(false);
  });
});
