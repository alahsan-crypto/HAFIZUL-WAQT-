import { describe, it, expect } from "vitest";
import { validateNotifyRequest, planPortalJobs, cleanMemberId, safeLink } from "../../supabase/functions/_shared/portalNotify.js";
import { makeReceipt, verifyReceipt } from "../../supabase/functions/_shared/receipt.js";

describe("Secure Notification API: validation", () => {
  const base = { title: "সিস্টেম আপডেট", body: "নতুন ফিচার", key: "update-2026-12", to: ["০৯০০০০০০০০১", "09 000-000-002"] };

  it("accepts Bengali digits and spaced Customer IDs without changing their format", () => {
    const { errors, value } = validateNotifyRequest(base);
    expect(errors).toEqual([]);
    expect(value.to).toEqual(["09000000001", "09000000002"]);
    expect(value.channels).toEqual(["push", "in_app"]);
    expect(value.link).toBe("/messages/notifications");
  });

  it("supports one, many and all users", () => {
    expect(validateNotifyRequest({ ...base, to: "09000000001" }).value.to).toEqual(["09000000001"]);
    expect(validateNotifyRequest({ ...base, to: "all" }).value.to).toBe("all");
    expect(validateNotifyRequest({ ...base, to: [] }).errors.length).toBe(1);
  });

  it("rejects unsafe links, unknown channels and missing keys", () => {
    expect(validateNotifyRequest({ ...base, link: "javascript:alert(1)" }).errors[0]).toMatch(/link/);
    expect(validateNotifyRequest({ ...base, channels: ["sms"] }).errors[0]).toMatch(/channels/);
    expect(validateNotifyRequest({ ...base, key: "" }).errors[0]).toMatch(/key/);
    expect(safeLink("//evil.example")).toBeUndefined();
    expect(safeLink("/routine")).toBe("/routine");
    expect(cleanMemberId(" ০৯১২৩ ")).toBe("09123");
  });
});

describe("Secure Notification API: planning", () => {
  it("plans one idempotent job per user per channel sharing one Notification Center row", () => {
    const { value } = validateNotifyRequest({ title: "T", key: "abc-123", to: "all", channels: ["push", "email", "in_app"] });
    const rows = planPortalJobs(value, ["u1", "u2"], new Date("2026-12-09T00:00:00Z"));
    expect(rows).toHaveLength(6);
    expect(new Set(rows.map((r) => r.idempotency_key)).size).toBe(6);
    expect(rows[0].idempotency_key).toBe("u1:push:api:abc-123");
    expect(new Set(rows.map((r) => r.payload.dedupe))).toEqual(new Set(["api:abc-123"]));
    // repeating the same request gives the same keys, so nothing is sent twice
    expect(planPortalJobs(value, ["u1", "u2"]).map((r) => r.idempotency_key)).toEqual(rows.map((r) => r.idempotency_key));
  });
});

describe("push receipts", () => {
  it("signs and verifies a job receipt", async () => {
    const r = await makeReceipt("job-1", "secret", "https://x.supabase.co/functions/v1/push-receipt");
    expect(r.j).toBe("job-1");
    expect(await verifyReceipt("job-1", r.s, "secret")).toBe(true);
    expect(await verifyReceipt("job-2", r.s, "secret")).toBe(false);
    expect(await verifyReceipt("job-1", r.s, "other")).toBe(false);
    expect(await makeReceipt("job-1", "", "u")).toBeNull();
  });
});
