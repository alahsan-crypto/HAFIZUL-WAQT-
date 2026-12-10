import { beforeEach, describe, expect, it, vi } from "vitest";

const store = { settings: null };
const getUser = vi.fn();
const rpc = vi.fn();
const upsertError = { value: null };

vi.mock("../../api/lib/supabase.js", () => ({
  isSupabaseConfigured: () => true,
  getSupabase: () => ({ auth: { getUser }, rpc }),
  dbGetSetting: async (k) => store[k] ?? null,
  dbSetSetting: async (k, v) => {
    if (upsertError.value) throw new Error(upsertError.value);
    store[k] = v;
    return true;
  },
}));

const { handleApiRequest } = await import("../../api/lib/handler.js");

const call = async (action, { method = "GET", body, token } = {}) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const res = await handleApiRequest(new Request(`https://x.test/api?action=${action}`, { method, headers, body: body ? JSON.stringify(body) : undefined }));
  return { status: res.status, body: await res.json() };
};

describe("site settings API", () => {
  beforeEach(() => {
    store.settings = null;
    upsertError.value = null;
    getUser.mockReset();
    rpc.mockReset();
  });

  it("serves sanitized public settings", async () => {
    const r = await call("public-settings");
    expect(r.status).toBe(200);
    expect(r.body.siteName).toBeTruthy();
  });

  it("refuses saving without a session", async () => {
    const r = await call("save-settings", { method: "POST", body: { content: { siteName: "x" } } });
    expect(r.status).toBe(401);
    expect(store.settings).toBeNull();
  });

  it("ignores a client-claimed admin email", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "u1", email: "someone@example.com" } }, error: null });
    rpc.mockResolvedValue({ data: false, error: null });
    const r = await call("save-settings", { method: "POST", token: "t", body: { adminEmail: process.env.SUPER_ADMIN_EMAIL || "admin@x", content: { siteName: "হ্যাক" } } });
    expect(r.status).toBe(403);
    expect(store.settings).toBeNull();
  });

  it("saves for the super admin and returns what visitors will see", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "u2", email: "boss@example.com" } }, error: null });
    rpc.mockResolvedValue({ data: true, error: null });
    const r = await call("save-settings", { method: "POST", token: "t", body: { content: { siteName: "নতুন নাম" } } });
    expect(r.status).toBe(200);
    expect(r.body.success).toBe(true);
    expect(r.body.settings.siteName).toBe("নতুন নাম");
    expect(store.settings.siteName).toBe("নতুন নাম");
  });

  it("reports a database failure instead of pretending it saved", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "u2", email: "boss@example.com" } }, error: null });
    rpc.mockResolvedValue({ data: true, error: null });
    upsertError.value = "permission denied";
    const r = await call("save-settings", { method: "POST", token: "t", body: { content: { siteName: "x" } } });
    expect(r.status).toBe(500);
    expect(r.body.error).toMatch(/permission denied/);
  });

  it("answers removed donation endpoints with 404", async () => {
    for (const a of ["donations", "submit-donation", "campaigns"]) {
      expect((await call(a)).status).toBe(404);
    }
  });
});

describe("Android app links", () => {
  it("serves assetlinks.json for the HAFIZUL WAQT APK", async () => {
    const r = await call("assetlinks");
    expect(r.status).toBe(200);
    expect(r.body[0].target.package_name).toBe("org.alahsan.hafizulwaqt");
    expect(r.body[0].target.sha256_cert_fingerprints[0]).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(r.body[0].relation).toContain("delegate_permission/common.handle_all_urls");
    expect(r.body).toHaveLength(1);
  });

  it("adds AL AHSAN MESSAGE only when its signing fingerprint is configured", async () => {
    const fp = Array.from({ length: 32 }, (_, i) => (i + 16).toString(16).toUpperCase().padStart(2, "0")).join(":");
    process.env.ANDROID_MESSAGE_CERT_SHA256 = `${fp.toLowerCase()}, not-a-fingerprint`;
    try {
      const r = await call("assetlinks");
      expect(r.body.map((e) => e.target.package_name)).toEqual(["org.alahsan.hafizulwaqt", "bd.org.alahsan.message"]);
      expect(r.body[1].target.sha256_cert_fingerprints).toEqual([fp]);
    } finally {
      delete process.env.ANDROID_MESSAGE_CERT_SHA256;
    }
  });
});
