/* eslint-disable react/prop-types */
import { useCallback, useEffect, useState } from "react";
import { Link, NavLink, Route, Routes } from "react-router-dom";
import toast from "react-hot-toast";
import { useNamaz } from "../context/NamazContext";
import { Button, Card, Field, Notice, SectionTitle, Toggle, inputCls } from "../components/ui";
import { JAMAAT_KEYS, isValidJamaatSpec } from "../lib/jamaat";
import { prayerLabel } from "../lib/format";
import SetupGuide from "../components/SetupGuide";
import { JAMAAT_REPEATS, jamaatPolicy } from "../lib/jamaat";
import { computeDay, DEFAULT_SETTINGS } from "../lib/prayer";
import { BD_DISTRICTS } from "../data/bangladesh";
import { locationKey } from "../context/NamazContext";
import { localNumber } from "../i18n";

const useL = () => { const { lang } = useNamaz(); return (bn, en) => (lang === "bn" ? bn : en); };
const fmt = (d) => (d ? new Date(d).toLocaleString() : "—");

function useRows(table, query = (q) => q, deps = []) {
  const { supabase } = useNamaz();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await query(supabase.from(table).select("*"));
    if (error) toast.error(error.message); else setRows(data || []);
    setLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, table, ...deps]);
  useEffect(() => { load(); }, [load]);
  return [rows, load, loading];
}

function usePlatform() {
  const { supabase, isSuperAdmin } = useNamaz();
  const [settings, setSettings] = useState({});
  const load = useCallback(async () => {
    const { data } = await supabase.from("platform_settings").select("*");
    setSettings(Object.fromEntries((data || []).map((r) => [r.key, r.value])));
  }, [supabase]);
  useEffect(() => { load(); }, [load]);
  const save = async (key, value, isPublic) => {
    if (!isSuperAdmin) { toast.error("Super admin only"); return false; }
    const row = { key, value };
    if (isPublic !== undefined) row.is_public = isPublic;
    const { error } = await supabase.from("platform_settings").upsert(row, { onConflict: "key" });
    if (error) { toast.error(error.message); return false; }
    toast.success("✓"); load(); return true;
  };
  return [settings, save, load];
}

const Stat = ({ label, value, tone = "" }) => (
  <Card className="!p-4"><p className="text-xs text-gray-500 dark:text-slate-400">{label}</p><p className={`text-2xl font-bold ${tone}`}>{value ?? "—"}</p></Card>
);

// ---------------------------------------------------------------- Overview
function Overview() {
  const { supabase } = useNamaz();
  const L = useL();
  const [o, setO] = useState(null);
  const [health, setHealth] = useState([]);
  useEffect(() => {
    supabase.rpc("admin_platform_overview").then(({ data, error }) => (error ? toast.error(error.message) : setO(data)));
    supabase.from("system_health_logs").select("*").order("created_at", { ascending: false }).limit(15).then(({ data }) => setHealth(data || []));
  }, [supabase]);
  const stale = (ts, min) => !ts || Date.now() - new Date(ts).getTime() > min * 60000;
  return (
    <>
      {o?.notifications_paused && <Notice tone="gold">⏸ {L("সব নোটিফিকেশন বন্ধ রাখা আছে", "All notifications are paused")}</Notice>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={L("মোট ব্যবহারকারী", "Users")} value={o?.users} />
        <Stat label={L("৭ দিনে সক্রিয়", "Active (7d)")} value={o?.active_users_7d} />
        <Stat label={L("অ্যাডমিন", "Admins")} value={o?.admins} />
        <Stat label={L("৭ দিনে ট্র্যাক করা নামাজ", "Prayers tracked (7d)")} value={o?.tracked_prayers_7d} />
        <Stat label={L("ইমেইল সাবস্ক্রাইবার", "Email subscribers")} value={o?.email_subscribers} />
        <Stat label={L("পুশ সাবস্ক্রাইবার / ডিভাইস", "Push users / devices")} value={o ? `${o.push_subscribers} / ${o.push_devices}` : null} />
        <Stat label={L("২৪ ঘণ্টায় পাঠানো", "Sent (24h)")} value={o?.sent_24h} tone="text-green-600" />
        <Stat label={L("২৪ ঘণ্টায় ব্যর্থ", "Failed (24h)")} value={o?.failed_24h} tone={o?.failed_24h ? "text-red-600" : ""} />
        <Stat label={L("অপেক্ষমাণ জব", "Queued jobs")} value={o?.jobs_pending} />
        <Stat label={L("ব্যর্থ জব", "Failed jobs")} value={o?.jobs_failed} tone={o?.jobs_failed ? "text-red-600" : ""} />
      </div>
      <Card>
        <SectionTitle>{L("সিস্টেম অবস্থা", "System health")}</SectionTitle>
        <div className="mb-3 grid gap-2 text-sm sm:grid-cols-2">
          <p>Scheduler: <strong className={stale(o?.last_scheduler_run, 25) ? "text-red-600" : "text-green-600"}>{fmt(o?.last_scheduler_run)}</strong></p>
          <p>Dispatcher: <strong className={stale(o?.last_dispatcher_run, 5) ? "text-amber-600" : "text-green-600"}>{fmt(o?.last_dispatcher_run)}</strong></p>
        </div>
        <p className="mb-2 text-xs text-gray-500">{L("Scheduler ২৫ মিনিটের বেশি না চললে Cron/Vault সেটআপ পরীক্ষা করুন। Dispatcher শুধু কাজ থাকলে লগ লেখে।", "If the scheduler has not run for 25+ minutes, check the Cron/Vault setup. The dispatcher only logs when it had work.")}</p>
        <ul className="divide-y divide-gray-100 text-sm dark:divide-slate-700">
          {health.map((h) => (
            <li key={h.id} className="flex flex-wrap gap-2 py-1.5">
              <span className={`rounded px-1.5 text-xs ${h.status === "ok" ? "bg-green-100 text-green-700" : h.status === "warning" ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-700"}`}>{h.status}</span>
              <span className="font-medium">{h.component}</span><span className="text-gray-600 dark:text-slate-300">{h.message}</span>
              <span className="ms-auto text-xs text-gray-400">{fmt(h.created_at)}</span>
            </li>
          ))}
          {!health.length && <li className="py-2 text-gray-500">—</li>}
        </ul>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Users & admins
function Users() {
  const { supabase, isSuperAdmin, user: me } = useNamaz();
  const L = useL();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(0);
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("admin_list_users", { _search: q || null, _limit: 50, _offset: page * 50 });
    if (error) toast.error(error.message); else setRows(data || []);
  }, [supabase, q, page]);
  useEffect(() => { load(); }, [load]);
  const call = async (fn, args) => { const { error } = await supabase.rpc(fn, args); if (error) toast.error(error.message); else { toast.success("✓"); load(); } };
  return (
    <Card>
      <SectionTitle right={<form onSubmit={(e) => { e.preventDefault(); setPage(0); load(); }} className="flex gap-2"><input className={inputCls} placeholder={L("ইমেইল বা নাম", "Email or name")} value={q} onChange={(e) => setQ(e.target.value)} /><Button variant="outline">{L("খুঁজুন", "Search")}</Button></form>}>
        {L("ব্যবহারকারী ও অ্যাডমিন", "Users & admins")}
      </SectionTitle>
      {!isSuperAdmin && <div className="mb-3"><Notice tone="blue">{L("শুধু সুপার অ্যাডমিন অ্যাডমিন নিয়োগ বা বাতিল করতে পারেন।", "Only the super admin can grant or revoke admins.")}</Notice></div>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead><tr className="text-start text-gray-500"><th className="p-2 text-start">User</th><th className="p-2 text-start">Roles</th><th className="p-2 text-start">Channels</th><th className="p-2 text-start">{L("শেষ দেখা", "Last seen")}</th><th className="p-2 text-start">Actions</th></tr></thead>
          <tbody>
            {rows.map((u) => {
              const isSuper = u.roles?.includes("super_admin"); const isAdm = u.roles?.includes("admin"); const self = u.id === me.id;
              return (
                <tr key={u.id} className={`border-t border-gray-100 dark:border-slate-700 ${!u.is_active ? "opacity-60" : ""}`}>
                  <td className="p-2"><p className="font-medium">{u.full_name || "—"}</p><p className="text-xs text-gray-500">{u.email}</p></td>
                  <td className="p-2">{(u.roles || []).map((r) => <span key={r} className={`me-1 rounded-full px-2 py-0.5 text-xs ${r === "super_admin" ? "bg-[#C9A227] text-white" : r === "admin" ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-600"}`}>{r}</span>)}</td>
                  <td className="p-2 text-xs">{[u.in_app_enabled && "in-app", u.email_enabled && "email", u.push_enabled && `push(${u.push_devices})`].filter(Boolean).join(", ") || "—"}{u.admin_paused && <span className="ms-1 text-amber-600">⏸</span>}</td>
                  <td className="p-2 text-xs">{fmt(u.last_seen_at)}</td>
                  <td className="p-2">
                    {!isSuper && !self && (
                      <div className="flex flex-wrap gap-1">
                        {isSuperAdmin && <Button variant="outline" className="!min-h-0 !py-1 text-xs" onClick={() => call("admin_set_role", { _target: u.id, _role: "admin", _grant: !isAdm })}>{isAdm ? L("অ্যাডমিন বাতিল", "Revoke admin") : L("অ্যাডমিন করুন", "Make admin")}</Button>}
                        <Button variant="outline" className="!min-h-0 !py-1 text-xs" onClick={() => call("admin_set_user_notification_pause", { _target: u.id, _paused: !u.admin_paused })}>{u.admin_paused ? L("রিমাইন্ডার চালু", "Resume reminders") : L("রিমাইন্ডার থামান", "Pause reminders")}</Button>
                        {(!isAdm || isSuperAdmin) && <Button variant={u.is_active ? "danger" : "outline"} className="!min-h-0 !py-1 text-xs" onClick={() => call("admin_set_user_active", { _target: u.id, _active: !u.is_active })}>{u.is_active ? L("নিষ্ক্রিয়", "Deactivate") : L("সক্রিয়", "Activate")}</Button>}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex gap-2"><Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>‹</Button><Button variant="outline" disabled={rows.length < 50} onClick={() => setPage(page + 1)}>›</Button></div>
    </Card>
  );
}

// ---------------------------------------------------------------- Prayer: methods, defaults, overrides
function Prayer() {
  const { supabase, isSuperAdmin } = useNamaz();
  const L = useL();
  const [methods, reloadMethods] = useRows("prayer_calculation_methods", (q) => q.order("sort_order"));
  const [overrides, reloadOverrides] = useRows("prayer_time_overrides", (q) => q.order("start_date", { ascending: false }));
  const [settings, saveSetting] = usePlatform();
  const [calc, setCalc] = useState(null);
  const [loc, setLoc] = useState(null);
  const [ov, setOv] = useState({ location_key: "", prayer: "dhuhr", start_date: "", end_date: "", offset_minutes: "", fixed_time: "", note: "" });
  useEffect(() => { setCalc(settings.default_calculation || null); setLoc(settings.default_location || null); }, [settings]);

  const updMethod = async (m, patch) => {
    const { error } = await supabase.from("prayer_calculation_methods").update(patch).eq("id", m.id);
    if (error) toast.error(error.message); else reloadMethods();
  };
  const addOverride = async (e) => {
    e.preventDefault();
    if (!ov.offset_minutes && !ov.fixed_time) return toast.error(L("অফসেট বা নির্দিষ্ট সময় দিন", "Give an offset or a fixed time"));
    const row = { ...ov, location_key: ov.location_key || null, offset_minutes: ov.offset_minutes ? Number(ov.offset_minutes) : null, fixed_time: ov.fixed_time || null };
    const { error } = await supabase.from("prayer_time_overrides").insert(row);
    if (error) toast.error(error.message); else { toast.success("✓"); reloadOverrides(); }
  };
  return (
    <>
      <Card>
        <SectionTitle>{L("হিসাব পদ্ধতি", "Calculation methods")}</SectionTitle>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead><tr className="text-gray-500"><th className="p-2 text-start">Code</th><th className="p-2 text-start">Name</th><th className="p-2">Fajr°</th><th className="p-2">Isha°</th><th className="p-2">{L("সক্রিয়", "Active")}</th></tr></thead>
            <tbody>{methods.map((m) => (
              <tr key={m.id} className="border-t border-gray-100 dark:border-slate-700">
                <td className="p-2 font-mono text-xs">{m.code}</td><td className="p-2">{m.name_bn}<br /><span className="text-xs text-gray-500">{m.name_en}</span></td>
                <td className="p-2 text-center">{m.fajr_angle ?? "—"}</td><td className="p-2 text-center">{m.isha_angle ?? (m.isha_interval_minutes ? `+${m.isha_interval_minutes}m` : "—")}</td>
                <td className="p-2 text-center"><input type="checkbox" className="toggle toggle-primary toggle-sm" checked={m.is_active} onChange={(e) => updMethod(m, { is_active: e.target.checked })} /></td>
              </tr>))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-gray-500">{L("কোণগুলো adhan লাইব্রেরির স্ট্যান্ডার্ড মান; এখানে তথ্য হিসেবে দেখানো।", "Angles are the adhan library's standard values, shown for reference.")}</p>
      </Card>

      {calc && (
        <Card>
          <SectionTitle>{L("প্ল্যাটফর্মের ডিফল্ট হিসাব ও লোকেশন", "Platform defaults")}</SectionTitle>
          {!isSuperAdmin && <div className="mb-3"><Notice tone="blue">{L("শুধু সুপার অ্যাডমিন বদলাতে পারেন।", "Super admin only.")}</Notice></div>}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={L("পদ্ধতি", "Method")}><select className={inputCls} value={calc.method_code} onChange={(e) => setCalc({ ...calc, method_code: e.target.value })}>{methods.filter((m) => m.is_active).map((m) => <option key={m.code} value={m.code}>{m.name_en}</option>)}</select></Field>
            <Field label="Asr"><select className={inputCls} value={calc.madhab} onChange={(e) => setCalc({ ...calc, madhab: e.target.value })}><option value="hanafi">Hanafi</option><option value="shafi">Shafi</option></select></Field>
            <Field label="High latitude"><select className={inputCls} value={calc.high_latitude_rule} onChange={(e) => setCalc({ ...calc, high_latitude_rule: e.target.value })}><option value="middle_of_the_night">Middle of the night</option><option value="seventh_of_the_night">Seventh of the night</option><option value="twilight_angle">Twilight angle</option></select></Field>
          </div>
          {loc && (
            <div className="mt-3 grid gap-3 sm:grid-cols-4">
              <Field label={L("নাম", "Label")}><input className={inputCls} value={loc.label} onChange={(e) => setLoc({ ...loc, label: e.target.value })} /></Field>
              <Field label="Latitude"><input type="number" step="0.0001" className={inputCls} value={loc.latitude} onChange={(e) => setLoc({ ...loc, latitude: Number(e.target.value) })} /></Field>
              <Field label="Longitude"><input type="number" step="0.0001" className={inputCls} value={loc.longitude} onChange={(e) => setLoc({ ...loc, longitude: Number(e.target.value) })} /></Field>
              <Field label="Timezone"><input className={inputCls} value={loc.timezone} onChange={(e) => setLoc({ ...loc, timezone: e.target.value })} /></Field>
            </div>
          )}
          <Button className="mt-3" disabled={!isSuperAdmin} onClick={async () => { await saveSetting("default_calculation", calc); if (loc) await saveSetting("default_location", loc); }}>{L("সংরক্ষণ", "Save")}</Button>
        </Card>
      )}

      <Card>
        <SectionTitle>{L("নামাজের সময় ওভাররাইড", "Prayer time overrides")}</SectionTitle>
        <p className="mb-3 text-xs text-gray-500">{L("যেমন: স্থানীয় জামাতের সময়, বা কয়েক মিনিট সতর্কতামূলক সমন্বয়। লোকেশন কী খালি রাখলে সব লোকেশনে প্রযোজ্য। উদাহরণ: BD-dhaka", "E.g. local jamaat time or a precautionary shift. Empty location key = all locations. Example key: BD-dhaka")}</p>
        <form onSubmit={addOverride} className="grid gap-2 sm:grid-cols-4">
          <input className={inputCls} placeholder="location key (BD-dhaka)" value={ov.location_key} onChange={(e) => setOv({ ...ov, location_key: e.target.value })} />
          <select className={inputCls} value={ov.prayer} onChange={(e) => setOv({ ...ov, prayer: e.target.value })}>{["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"].map((p) => <option key={p}>{p}</option>)}</select>
          <input type="date" required className={inputCls} value={ov.start_date} onChange={(e) => setOv({ ...ov, start_date: e.target.value })} />
          <input type="date" required className={inputCls} value={ov.end_date} onChange={(e) => setOv({ ...ov, end_date: e.target.value })} />
          <input type="number" className={inputCls} placeholder={L("অফসেট মিনিট (+/-)", "offset minutes (+/-)")} value={ov.offset_minutes} onChange={(e) => setOv({ ...ov, offset_minutes: e.target.value })} />
          <input type="time" className={inputCls} value={ov.fixed_time} onChange={(e) => setOv({ ...ov, fixed_time: e.target.value })} />
          <input className={inputCls} placeholder={L("নোট", "note")} value={ov.note} onChange={(e) => setOv({ ...ov, note: e.target.value })} />
          <Button type="submit">{L("যোগ করুন", "Add")}</Button>
        </form>
        <ul className="mt-3 divide-y divide-gray-100 text-sm dark:divide-slate-700">
          {overrides.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-mono text-xs">{o.location_key || "*"}</span><strong>{o.prayer}</strong>
              <span>{o.start_date} → {o.end_date}</span><span>{o.fixed_time ? `@ ${o.fixed_time.slice(0, 5)}` : `${o.offset_minutes > 0 ? "+" : ""}${o.offset_minutes} min`}</span>
              <span className="text-gray-500">{o.note}</span>
              <span className="ms-auto flex gap-1">
                <input type="checkbox" className="toggle toggle-primary toggle-sm" checked={o.is_active} onChange={async (e) => { await supabase.from("prayer_time_overrides").update({ is_active: e.target.checked }).eq("id", o.id); reloadOverrides(); }} />
                <Button variant="ghost" className="!min-h-0 text-red-600" onClick={async () => { await supabase.from("prayer_time_overrides").delete().eq("id", o.id); reloadOverrides(); }}>✕</Button>
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Mosques & jamaat times
const EMPTY_MOSQUE = { name: "", area: "", note: "", jamaat_times: {}, adhan_times: {} };
const cleanTimes = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, String(v || "").trim()]).filter(([, v]) => v));

/** Super admin: let a user manage this mosque's times without being an admin. */
function MosqueManagers({ mosque }) {
  const { supabase } = useNamaz();
  const L = useL();
  const [list, reload] = useRows("mosque_managers", (q) => q.eq("mosque_id", mosque.id), [mosque.id]);
  const [people, setPeople] = useState({});
  const [email, setEmail] = useState("");
  useEffect(() => {
    if (!list.length) return;
    supabase.from("profiles").select("id,email,full_name").in("id", list.map((x) => x.user_id))
      .then(({ data }) => setPeople(Object.fromEntries((data || []).map((p) => [p.id, p]))));
  }, [supabase, list]);
  const add = async (e) => {
    e.preventDefault();
    const { data: p } = await supabase.from("profiles").select("id").ilike("email", email.trim()).maybeSingle();
    if (!p) return toast.error(L("এই ইমেইলে কোনো ব্যবহারকারী নেই (আগে একবার লগইন করতে হবে)", "No user with this email (they must sign in once first)"));
    const { error } = await supabase.from("mosque_managers").insert({ user_id: p.id, mosque_id: mosque.id });
    if (error) return toast.error(error.message);
    setEmail(""); toast.success("✓"); reload();
  };
  return (
    <div className="mt-2 w-full rounded-lg bg-gray-50 p-2 text-xs dark:bg-slate-800">
      <p className="mb-1 font-medium">{L("মসজিদ ব্যবস্থাপক (শুধু এই মসজিদের সময় বদলাতে পারবেন)", "Mosque managers (can change only this mosque's times)")}</p>
      <ul className="mb-2 flex flex-wrap gap-2">
        {list.map((x) => (
          <li key={x.user_id} className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 dark:bg-slate-900">
            {people[x.user_id]?.email || x.user_id.slice(0, 8)}
            <button type="button" className="text-red-600" aria-label="remove" onClick={async () => { await supabase.from("mosque_managers").delete().eq("user_id", x.user_id).eq("mosque_id", mosque.id); reload(); }}>✕</button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex gap-2">
        <input type="email" required className={`${inputCls} !py-1`} placeholder={L("ব্যবহারকারীর ইমেইল", "User's email")} value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button variant="outline" className="!min-h-0 !py-1">{L("যোগ", "Add")}</Button>
      </form>
    </div>
  );
}

function Mosques() {
  const { supabase, lang, isAdmin, isSuperAdmin, managedMosques } = useNamaz();
  const L = useL();
  const [allRows, reload] = useRows("mosques", (q) => q.order("name"));
  const rows = isAdmin ? allRows : allRows.filter((m) => managedMosques.includes(m.id));
  const [form, setForm] = useState(EMPTY_MOSQUE);
  const [editing, setEditing] = useState(null);
  const [managersOf, setManagersOf] = useState(null);
  const setTime = (k, v) => setForm((f) => ({ ...f, jamaat_times: { ...f.jamaat_times, [k]: v } }));
  const setAdhan = (k, v) => setForm((f) => ({ ...f, adhan_times: { ...f.adhan_times, [k]: v } }));
  const submit = async (e) => {
    e.preventDefault();
    const times = cleanTimes(form.jamaat_times);
    const adhanTimes = cleanTimes(form.adhan_times);
    const bad = Object.entries({ ...times, ...adhanTimes }).find(([, v]) => !isValidJamaatSpec(v));
    if (bad) return toast.error(L(`${prayerLabel(bad[0], lang)}: "13:30" বা "+10" ধরনে লিখুন`, `${prayerLabel(bad[0], lang)}: use "13:30" or "+10"`));
    if (!editing && !isAdmin) return;
    const row = { name: form.name.trim(), area: form.area.trim() || null, note: form.note.trim() || null, jamaat_times: times, adhan_times: adhanTimes };
    const { error } = editing
      ? await supabase.from("mosques").update(row).eq("id", editing)
      : await supabase.from("mosques").insert(row);
    if (error) return toast.error(error.message);
    toast.success("✓"); setForm(EMPTY_MOSQUE); setEditing(null); reload();
  };
  const FIVE = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
  const guideSteps = [
    {
      title: L("মসজিদের নাম ও এলাকা লিখুন", "Enter the mosque name and area"),
      body: L("নিচের ফর্মে মসজিদের নাম (আবশ্যক) ও এলাকা লিখুন, যাতে ব্যবহারকারীরা সহজে চিনতে পারেন। যেমন: \"বায়তুল আমান জামে মসজিদ\" — এলাকা \"মিরপুর ১০\"।", "Type the mosque name (required) and area in the form below so users can recognise it, e.g. \"Baitul Aman Jame Masjid\", area \"Mirpur 10\"."),
      done: rows.length > 0,
    },
    {
      title: L("পাঁচ ওয়াক্তের জামাতের সময় দিন", "Fill in jamaat times for all five prayers"),
      body: L("২৪ ঘণ্টার ধরনে লিখুন: ফজর 05:30, যোহর 13:30, আসর 16:45, এশা 20:15। মাগরিবের জন্য \"+5\" লিখলে প্রতিদিন আজানের ৫ মিনিট পর ধরা হবে। জুমার সময়ও দিন (যেমন 13:15)। ইংরেজি সংখ্যা ব্যবহার করুন।", "Use 24-hour time: Fajr 05:30, Dhuhr 13:30, Asr 16:45, Isha 20:15. For Maghrib, \"+5\" means 5 minutes after the adhan every day. Add the Jumuah time too (e.g. 13:15)."),
      done: rows.some((m) => FIVE.every((k) => m.jamaat_times?.[k])),
    },
    {
      title: L("\"যোগ করুন\" চেপে সংরক্ষণ করুন এবং টগল চালু রাখুন", "Press Add and keep the toggle on"),
      body: L("তালিকায় মসজিদের ডান পাশের টগল চালু থাকলে তবেই ব্যবহারকারীরা মসজিদটি দেখতে পাবেন। সময় বদলালে ✎ চেপে আপডেট করুন, নতুন সময় থেকেই রিমাইন্ডার যাবে।", "Users only see mosques whose toggle is on. When times change, tap ✎ and update; reminders follow the new times."),
      done: rows.some((m) => m.is_active),
    },
    {
      title: L("ব্যবহারকারীদের মসজিদ বেছে নিতে বলুন", "Ask users to pick their mosque"),
      body: L("প্রত্যেক ব্যবহারকারী \"রিমাইন্ডার\" পেজে \"অনুমতি দিন\" চাপবেন এবং নিজের মসজিদ বেছে নেবেন। নিজেও একবার করে পরীক্ষা করে নিন।", "Each user opens the Reminders page, taps Allow and picks this mosque. Try it yourself once too."),
      action: <Link to="/namaz/notifications" className="inline-flex min-h-[40px] items-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100">{L("রিমাইন্ডার পেজে যান", "Open Reminders page")}</Link>,
    },
  ];
  return (
    <div className="space-y-4">
    {isAdmin && <SetupGuide
      lang={lang}
      title={L("মসজিদ ও জামাত সেটআপ গাইড", "Mosque & jamaat setup guide")}
      doneLabel={L("সেটআপ সম্পন্ন", "Setup complete")}
      steps={guideSteps}
      tip={L("★ চিহ্ন দিয়ে একটি মসজিদকে ডিফল্ট করুন: যাঁরা শুধু \"রিমাইন্ডার সেট করুন\" চেপেছেন, তাঁরা এই মসজিদের জামাত অনুযায়ী রিমাইন্ডার পাবেন। একাধিক মসজিদ যোগ করা যায়। কোনো মসজিদ সাময়িক বন্ধ রাখতে মুছে না ফেলে টগল বন্ধ করুন; যাঁরা সেটি বেছে নিয়েছেন তাঁদের সেটিংস থেকে যাবে।", "Mark one mosque ★ default: users who only tapped \"Set reminders\" get reminders for its jamaat. You can add several mosques. To pause one, switch its toggle off instead of deleting it so users' choices are kept.")}
    />}
    <Card>
      <SectionTitle>🕌 {L("মসজিদ ও জামাতের সময়", "Mosques & jamaat times")}</SectionTitle>
      <p className="mb-3 text-xs text-gray-500">{L("ব্যবহারকারীরা এখান থেকে নিজের মসজিদ বেছে নেবেন, রিমাইন্ডার এই জামাতের সময় ধরে যাবে। সময় ২৪ ঘণ্টা ধরনে (১৩:৩০) অথবা \"+১০\" (ওয়াক্ত শুরুর ১০ মিনিট পর)।", "Users pick their mosque here and reminders follow these jamaat times. Use 24-hour time (13:30) or \"+10\" (10 minutes after the waqt begins).")}</p>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-3">
          <input required disabled={!isAdmin} className={inputCls} placeholder={L("মসজিদের নাম", "Mosque name")} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className={inputCls} placeholder={L("এলাকা", "Area")} value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} />
          <input className={inputCls} placeholder={L("নোট", "Note")} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </div>
        <p className="text-sm font-medium">{L("আজানের সময়", "Adhan time")} <span className="text-xs font-normal text-gray-500">{L("(খালি রাখলে জামাতের ১৫ মিনিট আগে; মাগরিবে ওয়াক্ত শুরুতেই)", "(empty: 15 min before the jamaat; Maghrib at the waqt)")}</span></p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {JAMAAT_KEYS.map((k) => (
            <Field key={k} label={prayerLabel(k, lang)}>
              <input className={inputCls} placeholder={k === "maghrib" ? "+0" : "12:45"} value={form.adhan_times?.[k] || ""} onChange={(e) => setAdhan(k, e.target.value)} aria-label={`${k} adhan`} />
            </Field>
          ))}
        </div>
        <p className="text-sm font-medium">{L("জামাতের সময়", "Jamaat time")}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {JAMAAT_KEYS.map((k) => (
            <Field key={k} label={prayerLabel(k, lang)}>
              <input className={inputCls} placeholder={k === "maghrib" ? "+5" : "13:30"} value={form.jamaat_times?.[k] || ""} onChange={(e) => setTime(k, e.target.value)} aria-label={`${k} jamaat`} />
            </Field>
          ))}
        </div>
        <div className="flex gap-2">
          {(editing || isAdmin) && <Button type="submit">{editing ? L("আপডেট", "Update") : L("যোগ করুন", "Add")}</Button>}
          {editing && <Button variant="outline" type="button" onClick={() => { setEditing(null); setForm(EMPTY_MOSQUE); }}>{L("বাতিল", "Cancel")}</Button>}
        </div>
      </form>
      <ul className="mt-4 divide-y divide-gray-100 text-sm dark:divide-slate-700">
        {rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2 py-2">
            <strong>{m.name}</strong>{m.area && <span className="text-gray-500">({m.area})</span>}
            <span className="text-xs text-gray-600 dark:text-slate-300">{JAMAAT_KEYS.filter((k) => m.jamaat_times?.[k]).map((k) => `${prayerLabel(k, lang)} ${m.adhan_times?.[k] ? `${L("আজান", "adhan")} ${m.adhan_times[k]} / ` : ""}${m.jamaat_times[k]}`).join(" · ")}</span>
            <span className="ms-auto flex items-center gap-1">
              {isAdmin && <>
              <Button variant="ghost" className={`!min-h-0 ${m.is_default ? "text-[#C9A227]" : "text-gray-400"}`} title={L("ডিফল্ট মসজিদ: যাঁরা মসজিদ বাছেননি তাঁরা এটি অনুসরণ করবেন", "Default mosque: users who haven't picked one follow it")}
                onClick={async () => {
                  const clear = await supabase.from("mosques").update({ is_default: false }).eq("is_default", true);
                  if (clear.error) return toast.error(clear.error.message);
                  if (!m.is_default) { const { error } = await supabase.from("mosques").update({ is_default: true, is_active: true }).eq("id", m.id); if (error) return toast.error(error.message); }
                  toast.success("✓"); reload();
                }}>{m.is_default ? "★" : "☆"} <span className="text-xs">{L("ডিফল্ট", "Default")}</span></Button>
              <input type="checkbox" className="toggle toggle-primary toggle-sm" checked={m.is_active} aria-label="active" onChange={async (e) => { await supabase.from("mosques").update({ is_active: e.target.checked }).eq("id", m.id); reload(); }} />
              </>}
              <Button variant="ghost" className="!min-h-0" onClick={() => { setEditing(m.id); setForm({ name: m.name, area: m.area || "", note: m.note || "", jamaat_times: m.jamaat_times || {}, adhan_times: m.adhan_times || {} }); }}>✎</Button>
              {isSuperAdmin && <Button variant="ghost" className="!min-h-0" title={L("ব্যবস্থাপক", "Managers")} onClick={() => setManagersOf(managersOf === m.id ? null : m.id)}>👤</Button>}
              {isAdmin && <Button variant="ghost" className="!min-h-0 text-red-600" onClick={async () => { if (!confirm(L("মসজিদটি মুছে ফেলবেন?", "Delete this mosque?"))) return; await supabase.from("mosques").delete().eq("id", m.id); reload(); }}>✕</Button>}
            </span>
            {managersOf === m.id && <MosqueManagers mosque={m} />}
          </li>
        ))}
      </ul>
    </Card>
    </div>
  );
}

// ---------------------------------------------------------------- Date-wise jamaat calendar
const monthDays = (ym) => {
  const n = new Date(Date.UTC(ym.year, ym.month, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${ym.year}-${String(ym.month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`);
};
function JamaatCalendarAdmin() {
  const { supabase, lang, isAdmin, managedMosques } = useNamaz();
  const L = useL();
  const [allMosques] = useRows("mosques", (q) => q.order("name"));
  const mosques = isAdmin ? allMosques : allMosques.filter((m) => managedMosques.includes(m.id));
  // Which times this grid edits: the jamaat or the adhan.
  const [field, setField] = useState("jamaat_times");
  const [mosqueId, setMosqueId] = useState("");
  const d = new Date();
  const [ym, setYm] = useState({ year: d.getFullYear(), month: d.getMonth() + 1 });
  const [saved, setSaved] = useState({});
  const [raw, setRaw] = useState({});
  const [draft, setDraft] = useState({});
  const [bulk, setBulk] = useState({ from: "", to: "", prayer: "fajr", time: "" });
  const [busy, setBusy] = useState(false);
  const days = monthDays(ym);
  const mosque = mosques.find((m) => m.id === mosqueId) || null;

  useEffect(() => { if (!mosqueId && mosques.length) setMosqueId((mosques.find((m) => m.is_default) || mosques[0]).id); }, [mosques, mosqueId]);
  const load = useCallback(async () => {
    if (!mosqueId) return;
    const { data, error } = await supabase.from("mosque_jamaat_calendar").select("*").eq("mosque_id", mosqueId).gte("jamaat_date", days[0]).lte("jamaat_date", days[days.length - 1]);
    if (error) return toast.error(error.message);
    setRaw(Object.fromEntries((data || []).map((r) => [String(r.jamaat_date).slice(0, 10), r])));
    const map = Object.fromEntries((data || []).map((r) => [String(r.jamaat_date).slice(0, 10), { ...(r[field] || {}), note: r.note || "" }]));
    setSaved(map); setDraft(map);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, mosqueId, ym, field]);
  useEffect(() => { load(); }, [load]);

  const set = (date, k, v) => setDraft((x) => ({ ...x, [date]: { ...(x[date] || {}), [k]: v } }));
  const applyBulk = () => {
    if (!bulk.from || !bulk.to || !isValidJamaatSpec(bulk.time)) return toast.error(L("শুরু ও শেষ তারিখ এবং সঠিক সময় (যেমন 05:30 বা +10) দিন", "Give start and end dates and a valid time (e.g. 05:30 or +10)"));
    setDraft((x) => { const n = { ...x }; for (const day of days) if (day >= bulk.from && day <= bulk.to) n[day] = { ...(n[day] || {}), [bulk.prayer]: bulk.time.trim() }; return n; });
    toast(L("নিচের ঘরগুলো পূরণ হয়েছে, \"সংরক্ষণ\" চাপুন", "Filled below — press Save"), { icon: "✍️" });
  };
  const save = async () => {
    setBusy(true);
    const upserts = []; const deletes = [];
    for (const day of days) {
      const row = draft[day] || {};
      const times = Object.fromEntries(JAMAAT_KEYS.map((k) => [k, String(row[k] || "").trim()]).filter(([, v]) => v));
      const bad = Object.entries(times).find(([, v]) => !isValidJamaatSpec(v));
      if (bad) { setBusy(false); return toast.error(`${day} · ${prayerLabel(bad[0], lang)}: "13:30" / "+10"`); }
      const note = String(row.note || "").trim();
      const other = field === "jamaat_times" ? "adhan_times" : "jamaat_times";
      const keep = raw[day]?.[other] || {};
      if (Object.keys(times).length || note || Object.keys(keep).length) upserts.push({ mosque_id: mosqueId, jamaat_date: day, [field]: times, [other]: keep, note: note || null });
      else if (raw[day]) deletes.push(day);
    }
    if (upserts.length) { const { error } = await supabase.from("mosque_jamaat_calendar").upsert(upserts, { onConflict: "mosque_id,jamaat_date" }); if (error) { setBusy(false); return toast.error(error.message); } }
    if (deletes.length) { const { error } = await supabase.from("mosque_jamaat_calendar").delete().eq("mosque_id", mosqueId).in("jamaat_date", deletes); if (error) { setBusy(false); return toast.error(error.message); } }
    setBusy(false); toast.success(L("জামাতের ক্যালেন্ডার সংরক্ষণ হয়েছে। পরের রিমাইন্ডার থেকেই নতুন সময় ধরা হবে।", "Jamaat calendar saved. Reminders use the new times from the next run.")); load();
  };
  const shift = (n) => setYm(({ year, month }) => { const m = month + n; return { year: year + Math.floor((m - 1) / 12), month: ((m - 1 + 1200) % 12) + 1 }; });

  if (!mosques.length) return <Notice tone="gold">{L("আগে \"মসজিদ ও জামাত\" ট্যাবে একটি মসজিদ যোগ করুন।", "Add a mosque in the Mosques & jamaat tab first.")}</Notice>;
  return (
    <Card>
      <SectionTitle right={<div className="flex gap-2"><Button variant="outline" onClick={() => shift(-1)}>‹</Button><span className="self-center text-sm font-medium">{ym.year}-{String(ym.month).padStart(2, "0")}</span><Button variant="outline" onClick={() => shift(1)}>›</Button></div>}>
        📅 {L("তারিখভিত্তিক জামাতের ক্যালেন্ডার", "Date-wise jamaat calendar")}
      </SectionTitle>
      <p className="mb-3 text-xs text-gray-500">{L("যে দিনে জামাতের সময় মসজিদের স্বাভাবিক সময় থেকে আলাদা, শুধু সেই ঘরে সময় লিখুন (24 ঘণ্টা, যেমন 05:30, অথবা +10)। খালি ঘরে স্বাভাবিক সময় ধরা হবে (ধূসর লেখা)। ব্যবহারকারীদের কিছু করতে হবে না, রিমাইন্ডার নিজে থেকেই নতুন সময় ধরবে।", "Only fill the days whose jamaat differs from the mosque's usual time (24-hour, e.g. 05:30, or +10). Empty cells use the usual time (grey). Users don't need to do anything; reminders follow automatically.")}</p>
      <div className="mb-3 flex flex-wrap gap-2">
        <select className={`${inputCls} max-w-sm`} value={mosqueId} onChange={(e) => setMosqueId(e.target.value)}>
          {mosques.map((m) => <option key={m.id} value={m.id}>{m.name}{m.is_default ? " ★" : ""}</option>)}
        </select>
        <div className="inline-flex rounded-xl border border-gray-200 p-1 dark:border-slate-700" role="tablist">
          {[["jamaat_times", L("জামাতের সময়", "Jamaat times")], ["adhan_times", L("আজানের সময়", "Adhan times")]].map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={field === k} onClick={() => setField(k)}
              className={`rounded-lg px-3 py-1 text-sm ${field === k ? "bg-primary text-white" : ""}`}>{label}</button>
          ))}
        </div>
      </div>
      <div className="mb-4 grid gap-2 rounded-xl border border-dashed border-gray-300 p-3 sm:grid-cols-5 dark:border-slate-600">
        <Field label={L("শুরুর তারিখ", "From")}><input type="date" className={inputCls} min={days[0]} max={days[days.length - 1]} value={bulk.from} onChange={(e) => setBulk({ ...bulk, from: e.target.value })} /></Field>
        <Field label={L("শেষ তারিখ", "To")}><input type="date" className={inputCls} min={days[0]} max={days[days.length - 1]} value={bulk.to} onChange={(e) => setBulk({ ...bulk, to: e.target.value })} /></Field>
        <Field label={L("ওয়াক্ত", "Prayer")}><select className={inputCls} value={bulk.prayer} onChange={(e) => setBulk({ ...bulk, prayer: e.target.value })}>{JAMAAT_KEYS.map((k) => <option key={k} value={k}>{prayerLabel(k, lang)}</option>)}</select></Field>
        <Field label={L("সময়", "Time")}><input className={inputCls} placeholder="05:30" value={bulk.time} onChange={(e) => setBulk({ ...bulk, time: e.target.value })} /></Field>
        <div className="flex items-end"><Button variant="outline" className="w-full" onClick={applyBulk}>{L("একসাথে বসান", "Fill range")}</Button></div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-xs">
          <thead><tr className="text-gray-500"><th className="p-1 text-start">{L("তারিখ", "Date")}</th>{JAMAAT_KEYS.map((k) => <th key={k} className="p-1 text-start">{prayerLabel(k, lang)}</th>)}<th className="p-1 text-start">{L("নোট", "Note")}</th></tr></thead>
          <tbody>
            {days.map((day) => (
              <tr key={day} className={`border-t border-gray-100 dark:border-slate-800 ${saved[day] ? "bg-amber-50 dark:bg-amber-500/10" : ""}`}>
                <td className="p-1 font-medium">{day.slice(8)}</td>
                {JAMAAT_KEYS.map((k) => (
                  <td key={k} className="p-1"><input className={`${inputCls} !px-2 !py-1`} placeholder={mosque?.[field]?.[k] || "—"} value={draft[day]?.[k] || ""} onChange={(e) => set(day, k, e.target.value)} aria-label={`${day} ${k}`} /></td>
                ))}
                <td className="p-1"><input className={`${inputCls} !px-2 !py-1`} value={draft[day]?.note || ""} onChange={(e) => set(day, "note", e.target.value)} aria-label={`${day} note`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button className="mt-4" onClick={save} disabled={busy}>{busy ? "…" : L("সংরক্ষণ", "Save")}</Button>
    </Card>
  );
}

// ---------------------------------------------------------------- Waqt calendar (when each waqt begins)
const WAQT_KEYS = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];
const WAQT_RE = /^(?:([01]?\d|2[0-3]):([0-5]\d)|([+-])(\d{1,3}))$/;
const hhmm = (d, tz) => (d ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(d) : "");
/** "05:12" = fixed start time, "+3" / "-2" = shift the calculated time. */
const parseWaqtCell = (v) => {
  const m = WAQT_RE.exec(String(v || "").trim());
  if (!m) return null;
  if (m[1] !== undefined) return { fixed_time: `${m[1].padStart(2, "0")}:${m[2]}`, offset_minutes: null };
  const n = Number(m[4]) * (m[3] === "-" ? -1 : 1);
  return n ? { fixed_time: null, offset_minutes: n } : null;
};
const cellOf = (row) => (row.fixed_time ? String(row.fixed_time).slice(0, 5) : row.offset_minutes > 0 ? `+${row.offset_minutes}` : String(row.offset_minutes));

function WaqtCalendarAdmin() {
  const { supabase, lang, platform } = useNamaz();
  const L = useL();
  const d = new Date();
  const [ym, setYm] = useState({ year: d.getFullYear(), month: d.getMonth() + 1 });
  const [area, setArea] = useState("");          // "" = every area
  const [saved, setSaved] = useState({});
  const [draft, setDraft] = useState({});
  const [bulk, setBulk] = useState({ from: "", to: "", prayer: "fajr", value: "" });
  const [busy, setBusy] = useState(false);
  const days = monthDays(ym);
  const district = BD_DISTRICTS.find((x) => x.name === area) || null;
  const key = district ? locationKey({ country_code: "BD", district: district.name }) : null;
  const def = platform?.default_location || { latitude: 23.8103, longitude: 90.4125, timezone: "Asia/Dhaka" };
  const tz = district ? "Asia/Dhaka" : def.timezone || "Asia/Dhaka";
  const lat = district ? district.lat : def.latitude;
  const lng = district ? district.lng : def.longitude;
  const calc = { ...DEFAULT_SETTINGS, ...(platform?.default_calculation || {}) };
  const computed = Object.fromEntries(days.map((day) => {
    try { return [day, computeDay({ latitude: lat, longitude: lng, date: day, timeZone: tz, settings: calc, overrides: [] })]; } catch { return [day, {}]; }
  }));

  const load = useCallback(async () => {
    let q = supabase.from("prayer_time_overrides").select("*").eq("from_calendar", true).gte("start_date", days[0]).lte("start_date", days[days.length - 1]);
    q = key ? q.eq("location_key", key) : q.is("location_key", null);
    const { data, error } = await q;
    if (error) return toast.error(error.message);
    const map = {};
    for (const r of data || []) { const day = String(r.start_date).slice(0, 10); map[day] = { ...(map[day] || {}), [r.prayer]: cellOf(r) }; }
    setSaved(map); setDraft(map);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, key, ym]);
  useEffect(() => { load(); }, [load]);

  const set = (day, k, v) => setDraft((x) => ({ ...x, [day]: { ...(x[day] || {}), [k]: v } }));
  const applyBulk = () => {
    if (!bulk.from || !bulk.to || !parseWaqtCell(bulk.value)) return toast.error(L("শুরু ও শেষ তারিখ এবং সময় (যেমন 05:10) বা মিনিট (+2 / -1) দিন", "Give dates and a time (05:10) or minutes (+2 / -1)"));
    setDraft((x) => { const n = { ...x }; for (const day of days) if (day >= bulk.from && day <= bulk.to) n[day] = { ...(n[day] || {}), [bulk.prayer]: bulk.value.trim() }; return n; });
    toast(L("নিচের ঘরগুলো পূরণ হয়েছে, \"সংরক্ষণ\" চাপুন", "Filled below — press Save"), { icon: "✍️" });
  };
  const save = async () => {
    const rows = [];
    for (const day of days) for (const k of WAQT_KEYS) {
      const v = String(draft[day]?.[k] || "").trim();
      if (!v) continue;
      const parsed = parseWaqtCell(v);
      if (!parsed) return toast.error(`${day} · ${prayerLabel(k, lang)}: "05:10" / "+2" / "-1"`);
      rows.push({ location_key: key, prayer: k, start_date: day, end_date: day, ...parsed, from_calendar: true, note: L("ওয়াক্ত ক্যালেন্ডার", "Waqt calendar") });
    }
    setBusy(true);
    let del = supabase.from("prayer_time_overrides").delete().eq("from_calendar", true).gte("start_date", days[0]).lte("start_date", days[days.length - 1]);
    del = key ? del.eq("location_key", key) : del.is("location_key", null);
    const a = await del;
    if (a.error) { setBusy(false); return toast.error(a.error.message); }
    if (rows.length) { const b = await supabase.from("prayer_time_overrides").insert(rows); if (b.error) { setBusy(false); return toast.error(b.error.message); } }
    setBusy(false);
    toast.success(L("ওয়াক্তের ক্যালেন্ডার সংরক্ষণ হয়েছে। অ্যাপ ও রিমাইন্ডার নতুন সময় ধরবে।", "Waqt calendar saved. The app and reminders use the new times."));
    load();
  };
  const shift = (n) => setYm(({ year, month }) => { const m = month + n; return { year: year + Math.floor((m - 1) / 12), month: ((m - 1 + 1200) % 12) + 1 }; });

  return (
    <Card>
      <SectionTitle right={<div className="flex gap-2"><Button variant="outline" onClick={() => shift(-1)}>‹</Button><span className="self-center text-sm font-medium">{ym.year}-{String(ym.month).padStart(2, "0")}</span><Button variant="outline" onClick={() => shift(1)}>›</Button></div>}>
        🕰️ {L("ওয়াক্ত শুরুর ক্যালেন্ডার", "Waqt start calendar")}
      </SectionTitle>
      <p className="mb-3 text-xs text-gray-500">{L("ধূসর লেখা হলো হিসাব করা সময়। কোনো দিনের ওয়াক্ত শুরুর সময় বদলাতে ঘরে সময় লিখুন (যেমন 05:10), অথবা হিসাবের সাথে মিনিট যোগ/বিয়োগ করুন (+2 / -1)। খালি ঘরে হিসাবের সময়ই থাকবে। সংরক্ষণ করলে অ্যাপ, আজান আর সব রিমাইন্ডার নিজে থেকেই নতুন সময় ধরবে।", "Grey text is the calculated time. To change when a waqt begins on a day, type a time (05:10) or shift it by minutes (+2 / -1). Empty cells keep the calculated time. The app, adhan and reminders follow automatically.")}</p>
      <Field label={L("এলাকা", "Area")}>
        <select className={`${inputCls} max-w-sm`} value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">{L("— সব এলাকা —", "— Every area —")}</option>
          {BD_DISTRICTS.map((x) => <option key={x.name} value={x.name}>{lang === "bn" ? x.bn : x.name}</option>)}
        </select>
      </Field>
      <div className="my-4 grid gap-2 rounded-xl border border-dashed border-gray-300 p-3 sm:grid-cols-5 dark:border-slate-600">
        <Field label={L("শুরুর তারিখ", "From")}><input type="date" className={inputCls} min={days[0]} max={days[days.length - 1]} value={bulk.from} onChange={(e) => setBulk({ ...bulk, from: e.target.value })} /></Field>
        <Field label={L("শেষ তারিখ", "To")}><input type="date" className={inputCls} min={days[0]} max={days[days.length - 1]} value={bulk.to} onChange={(e) => setBulk({ ...bulk, to: e.target.value })} /></Field>
        <Field label={L("ওয়াক্ত", "Prayer")}><select className={inputCls} value={bulk.prayer} onChange={(e) => setBulk({ ...bulk, prayer: e.target.value })}>{WAQT_KEYS.map((k) => <option key={k} value={k}>{prayerLabel(k, lang)}</option>)}</select></Field>
        <Field label={L("সময় বা মিনিট", "Time or minutes")}><input className={inputCls} placeholder="05:10 / +2" value={bulk.value} onChange={(e) => setBulk({ ...bulk, value: e.target.value })} /></Field>
        <div className="flex items-end"><Button variant="outline" className="w-full" onClick={applyBulk}>{L("একসাথে বসান", "Fill range")}</Button></div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-xs">
          <thead><tr className="text-gray-500"><th className="p-1 text-start">{L("তারিখ", "Date")}</th>{WAQT_KEYS.map((k) => <th key={k} className="p-1 text-start">{prayerLabel(k, lang)}</th>)}</tr></thead>
          <tbody>
            {days.map((day) => (
              <tr key={day} className={`border-t border-gray-100 dark:border-slate-800 ${saved[day] ? "bg-amber-50 dark:bg-amber-500/10" : ""}`}>
                <td className="p-1 font-medium">{localNumber(Number(day.slice(8)), lang)}</td>
                {WAQT_KEYS.map((k) => (
                  <td key={k} className="p-1"><input className={`${inputCls} !px-2 !py-1`} placeholder={hhmm(computed[day]?.[k], tz)} value={draft[day]?.[k] || ""} onChange={(e) => set(day, k, e.target.value)} aria-label={`${day} ${k}`} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button className="mt-4" onClick={save} disabled={busy}>{busy ? "…" : L("সংরক্ষণ", "Save")}</Button>
    </Card>
  );
}

// ---------------------------------------------------------------- Jamaat reminder rule (one rule for everyone)
function JamaatRuleAdmin() {
  const { isSuperAdmin } = useNamaz();
  const L = useL();
  const [settings, save] = usePlatform();
  const cur = jamaatPolicy(settings.jamaat_reminders);
  const [form, setForm] = useState(null);
  const f = form || cur;
  return (
    <Card>
      <SectionTitle>⏱️ {L("জামাত রিমাইন্ডারের নিয়ম", "Jamaat reminder rule")}</SectionTitle>
      <p className="mb-2 text-xs text-gray-500">{L("গ্রাহকরা শুধু \"অনুমতি দিন\" চাপেন; কখন থেকে আর কত মিনিট পর পর নোটিফিকেশন যাবে, তা এখান থেকে সবার জন্য ঠিক হয়।", "Users only tap \"Allow\"; when reminders start and how often they repeat is set here for everyone.")}</p>
      <Toggle label={L("নিয়ম অ্যাডমিন ঠিক করবে (গ্রাহক বদলাতে পারবে না)", "Admin sets the rule (users can't change it)")} checked={f.admin_controlled} disabled={!isSuperAdmin} onChange={(v) => setForm({ ...f, admin_controlled: v })} />
      <Toggle label={L("ওয়াক্ত শুরু থেকেই রিমাইন্ডার, আজানের সময় আজান", "Start at the waqt, adhan at adhan time")} checked={f.start_from_waqt} disabled={!isSuperAdmin} onChange={(v) => setForm({ ...f, start_from_waqt: v })} />
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <Field label={L("কত মিনিট পর পর", "Repeat every")}>
          <select className={inputCls} disabled={!isSuperAdmin} value={f.repeat_minutes} onChange={(e) => setForm({ ...f, repeat_minutes: Number(e.target.value) })}>
            {JAMAAT_REPEATS.map((n) => <option key={n} value={n}>{localNumber(n, "bn")} {L("মিনিট", "minutes")}</option>)}
          </select>
        </Field>
        <Field label={L("মাগরিবে ওয়াক্তের কত মিনিট আগে থেকে", "Maghrib: start this many minutes before the waqt")}>
          <input type="number" min={0} max={60} className={inputCls} disabled={!isSuperAdmin} value={f.maghrib_lead_minutes} onChange={(e) => setForm({ ...f, maghrib_lead_minutes: Number(e.target.value) })} />
        </Field>
        <Field label={L("আজান জামাতের কত মিনিট আগে (মসজিদে আজানের সময় না থাকলে)", "Adhan this many minutes before the jamaat (when the mosque has no adhan time)")}>
          <input type="number" min={0} max={60} className={inputCls} disabled={!isSuperAdmin} value={f.adhan_before_jamaat_minutes} onChange={(e) => setForm({ ...f, adhan_before_jamaat_minutes: Number(e.target.value) })} />
        </Field>
        <Field label={L("জামাতের সর্বোচ্চ কত মিনিট আগে থেকে", "At most this many minutes before the jamaat")} hint={L("ওয়াক্ত আর জামাতের মাঝে অনেক সময় থাকলে (যেমন এশা) এর আগে থেকে শুরু হবে না", "Stops long gaps (e.g. Isha) from starting too early")}>
          <input type="number" min={15} max={240} className={inputCls} disabled={!isSuperAdmin} value={f.max_window_minutes} onChange={(e) => setForm({ ...f, max_window_minutes: Number(e.target.value) })} />
        </Field>
      </div>
      {isSuperAdmin
        ? <Button className="mt-3" onClick={async () => { if (await save("jamaat_reminders", jamaatPolicy(f), true)) setForm(null); }}>{L("সংরক্ষণ", "Save")}</Button>
        : <p className="mt-2 text-xs text-gray-500">{L("শুধু সুপার অ্যাডমিন বদলাতে পারেন।", "Super admin only.")}</p>}
    </Card>
  );
}

// ---------------------------------------------------------------- Adhan
function AdhanAdmin() {
  const { isSuperAdmin } = useNamaz();
  const L = useL();
  const [settings, save] = usePlatform();
  const cur = settings.adhan || { enabled: true, audio_url: "/namaz-adhan.mp3" };
  const [form, setForm] = useState(null);
  const f = form || cur;
  return (
    <Card>
      <SectionTitle>🔊 {L("আজানের শব্দ", "Adhan sound")}</SectionTitle>
      <p className="mb-2 text-xs text-gray-500">{L("ওয়াক্ত শুরু হলে অ্যাপ খোলা থাকলে এই আজান বাজবে, আর নোটিফিকেশনে চাপ দিলে আজানের পপআপ খুলবে। নিজের রেকর্ডিং ব্যবহার করতে MP3 ফাইলের লিংক দিন।", "When the waqt begins this adhan plays if the app is open, and tapping a notification opens the adhan pop-up. Paste an MP3 link to use your own recording.")}</p>
      <Toggle label={L("আজান চালু", "Adhan on")} checked={f.enabled !== false} disabled={!isSuperAdmin} onChange={(v) => setForm({ ...f, enabled: v })} />
      <Field label={L("আজানের অডিও লিংক", "Adhan audio link")}><input className={inputCls} disabled={!isSuperAdmin} value={f.audio_url || ""} onChange={(e) => setForm({ ...f, audio_url: e.target.value })} /></Field>
      <div className="mt-3 flex gap-2">
        <Button variant="outline" onClick={() => new Audio(f.audio_url || "/namaz-adhan.mp3").play().catch(() => toast.error("✕"))}>▶ {L("শুনে দেখুন", "Preview")}</Button>
        {isSuperAdmin && <Button onClick={async () => { if (await save("adhan", { enabled: f.enabled !== false, audio_url: (f.audio_url || "").trim() || "/namaz-adhan.mp3" }, true)) { setForm(null); } }}>{L("সংরক্ষণ", "Save")}</Button>}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Notifications: switches, queue, logs
function NotificationsAdmin() {
  const { supabase, isSuperAdmin } = useNamaz();
  const L = useL();
  const [settings, saveSetting] = usePlatform();
  const [status, setStatus] = useState("failed");
  const [jobs, reloadJobs] = useRows("notification_jobs", (q) => (status === "all" ? q : q.eq("status", status)).order("scheduled_at", { ascending: false }).limit(100), [status]);
  const [logs] = useRows("notification_logs", (q) => q.order("created_at", { ascending: false }).limit(50));
  const g = settings.notifications_global || {};
  const sched = settings.scheduler || {};
  const setG = (patch) => saveSetting("notifications_global", { ...g, ...patch }, true);
  const act = async (fn, id) => { const { error } = await supabase.rpc(fn, { _job: id }); if (error) toast.error(error.message); else reloadJobs(); };
  return (
    <>
      <Card>
        <SectionTitle>{L("নোটিফিকেশন নিয়ন্ত্রণ", "Notification controls")}</SectionTitle>
        {!isSuperAdmin && <div className="mb-2"><Notice tone="blue">{L("শুধু সুপার অ্যাডমিন বদলাতে পারেন।", "Super admin only.")}</Notice></div>}
        <div className="divide-y divide-gray-100 dark:divide-slate-700">
          <Toggle label={L("সব নোটিফিকেশন সাময়িক বন্ধ", "Pause ALL notifications")} checked={g.paused} disabled={!isSuperAdmin} onChange={(v) => setG({ paused: v })} />
          <Toggle label="In-app" checked={g.in_app !== false} disabled={!isSuperAdmin} onChange={(v) => setG({ in_app: v })} />
          <Toggle label="Email (Resend)" checked={g.email !== false} disabled={!isSuperAdmin} onChange={(v) => setG({ email: v })} />
          <Toggle label="Web Push" checked={g.push !== false} disabled={!isSuperAdmin} onChange={(v) => setG({ push: v })} />
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label={L("আগাম পরিকল্পনা (ঘণ্টা)", "Lookahead (hours)")}><input type="number" min="1" max="24" className={inputCls} defaultValue={sched.lookahead_hours ?? 6} disabled={!isSuperAdmin} onBlur={(e) => saveSetting("scheduler", { ...sched, lookahead_hours: Number(e.target.value) })} /></Field>
        </div>
      </Card>
      <Card>
        <SectionTitle right={<select className="select select-bordered select-sm dark:bg-slate-900" value={status} onChange={(e) => setStatus(e.target.value)}>{["failed", "pending", "retry", "processing", "sent", "skipped", "cancelled", "all"].map((s) => <option key={s}>{s}</option>)}</select>}>{L("নোটিফিকেশন কিউ", "Notification queue")}</SectionTitle>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-xs">
            <thead><tr className="text-gray-500"><th className="p-2 text-start">Scheduled</th><th className="p-2 text-start">Kind</th><th className="p-2 text-start">Channel</th><th className="p-2 text-start">Status</th><th className="p-2 text-start">Attempts</th><th className="p-2 text-start">Error</th><th className="p-2" /></tr></thead>
            <tbody>{jobs.map((j) => (
              <tr key={j.id} className="border-t border-gray-100 dark:border-slate-700">
                <td className="p-2">{fmt(j.scheduled_at)}</td><td className="p-2">{j.kind}{j.payload?.prayer ? ` · ${j.payload.prayer}` : ""}</td><td className="p-2">{j.channel}</td>
                <td className="p-2">{j.status}</td><td className="p-2">{j.attempts}/{j.max_attempts}</td><td className="max-w-[220px] truncate p-2 text-red-600" title={j.last_error || ""}>{j.last_error}</td>
                <td className="p-2 whitespace-nowrap">
                  {["failed", "cancelled"].includes(j.status) && <Button variant="ghost" className="!min-h-0 !py-0 text-xs" onClick={() => act("admin_retry_job", j.id)}>Retry</Button>}
                  {["pending", "retry", "failed"].includes(j.status) && <Button variant="ghost" className="!min-h-0 !py-0 text-xs text-red-600" onClick={() => act("admin_cancel_job", j.id)}>Cancel</Button>}
                </td>
              </tr>))}
            </tbody>
          </table>
          {!jobs.length && <p className="p-2 text-sm text-gray-500">—</p>}
        </div>
      </Card>
      <Card>
        <SectionTitle>{L("ডেলিভারি লগ", "Delivery logs")}</SectionTitle>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-xs">
            <thead><tr className="text-gray-500"><th className="p-2 text-start">Time</th><th className="p-2 text-start">Channel</th><th className="p-2 text-start">Provider</th><th className="p-2 text-start">Status</th><th className="p-2 text-start">Detail</th></tr></thead>
            <tbody>{logs.map((l) => (
              <tr key={l.id} className="border-t border-gray-100 dark:border-slate-700">
                <td className="p-2">{fmt(l.created_at)}</td><td className="p-2">{l.channel}</td><td className="p-2">{l.provider || "—"}{l.provider_status ? ` (${l.provider_status})` : ""}</td>
                <td className={`p-2 ${l.status === "sent" ? "text-green-600" : l.status === "failed" ? "text-red-600" : "text-gray-500"}`}>{l.status}</td>
                <td className="max-w-[260px] truncate p-2" title={l.error || l.provider_message_id || ""}>{l.error || l.provider_message_id || ""}</td>
              </tr>))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Templates
function Templates() {
  const { supabase } = useNamaz();
  const L = useL();
  const [kind, setKind] = useState("notification_templates");
  const [rows, reload] = useRows(kind, (q) => q.order("template_key").order("language"), [kind]);
  const [edit, setEdit] = useState(null);
  const save = async () => {
    const { id, ...rest } = edit;
    const patch = kind === "notification_templates" ? { title: rest.title, body: rest.body, is_active: rest.is_active } : { subject: rest.subject, html_body: rest.html_body, text_body: rest.text_body, is_active: rest.is_active };
    const { error } = await supabase.from(kind).update(patch).eq("id", id);
    if (error) toast.error(error.message); else { toast.success("✓"); setEdit(null); reload(); }
  };
  return (
    <Card>
      <SectionTitle right={<select className="select select-bordered select-sm dark:bg-slate-900" value={kind} onChange={(e) => { setKind(e.target.value); setEdit(null); }}><option value="notification_templates">Push / in-app</option><option value="email_templates">Email</option></select>}>{L("টেমপ্লেট", "Templates")}</SectionTitle>
      <p className="mb-3 text-xs text-gray-500">{L("ভেরিয়েবল", "Variables")}: {"{{prayer}} {{time}} {{minutes}} {{location}} {{title}} {{body}} {{manage_url}}"}</p>
      <ul className="divide-y divide-gray-100 dark:divide-slate-700">
        {rows.map((r) => (
          <li key={r.id} className="py-2">
            {edit?.id === r.id ? (
              <div className="space-y-2">
                {kind === "notification_templates" ? (<>
                  <input className={inputCls} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
                  <textarea className={inputCls} rows={2} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
                </>) : (<>
                  <input className={inputCls} value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} />
                  <textarea className={`${inputCls} font-mono text-xs`} rows={6} value={edit.html_body} onChange={(e) => setEdit({ ...edit, html_body: e.target.value })} />
                  <textarea className={inputCls} rows={2} value={edit.text_body || ""} onChange={(e) => setEdit({ ...edit, text_body: e.target.value })} />
                </>)}
                <div className="flex gap-2"><Button onClick={save}>{L("সংরক্ষণ", "Save")}</Button><Button variant="outline" onClick={() => setEdit(null)}>{L("বাতিল", "Cancel")}</Button></div>
              </div>
            ) : (
              <div className="flex items-start justify-between gap-2 text-sm">
                <div><span className="font-mono text-xs">{r.template_key}</span> <span className="rounded bg-gray-100 px-1 text-xs dark:bg-slate-700">{r.language}</span>
                  <p className="font-medium">{r.title || r.subject}</p><p className="text-xs text-gray-500">{r.body || r.text_body}</p></div>
                <Button variant="ghost" onClick={() => setEdit(r)}>{L("সম্পাদনা", "Edit")}</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------- Announcements + Ramadan
function Announcements() {
  const { supabase } = useNamaz();
  const L = useL();
  const [rows, reload] = useRows("announcements", (q) => q.order("created_at", { ascending: false }));
  const blank = { title_bn: "", title_en: "", body_bn: "", body_en: "", link: "", is_published: false, notify_users: false, ends_at: "" };
  const [f, setF] = useState(blank);
  const submit = async (e) => {
    e.preventDefault();
    const { error } = await supabase.from("announcements").insert({ ...f, ends_at: f.ends_at || null, link: f.link || null, title_en: f.title_en || null, body_en: f.body_en || null });
    if (error) toast.error(error.message); else { toast.success("✓"); setF(blank); reload(); }
  };
  const upd = async (id, patch) => { const { error } = await supabase.from("announcements").update(patch).eq("id", id); if (error) toast.error(error.message); else reload(); };
  return (
    <Card>
      <SectionTitle>{L("ঘোষণা", "Announcements")}</SectionTitle>
      <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
        <input required className={inputCls} placeholder="শিরোনাম (বাংলা)" value={f.title_bn} onChange={(e) => setF({ ...f, title_bn: e.target.value })} />
        <input className={inputCls} placeholder="Title (English)" value={f.title_en} onChange={(e) => setF({ ...f, title_en: e.target.value })} />
        <textarea required className={inputCls} rows={3} placeholder="বিস্তারিত (বাংলা)" value={f.body_bn} onChange={(e) => setF({ ...f, body_bn: e.target.value })} />
        <textarea className={inputCls} rows={3} placeholder="Body (English)" value={f.body_en} onChange={(e) => setF({ ...f, body_en: e.target.value })} />
        <input className={inputCls} placeholder="Link (optional)" value={f.link} onChange={(e) => setF({ ...f, link: e.target.value })} />
        <Field label={L("শেষ হবে (ঐচ্ছিক)", "Ends at (optional)")}><input type="datetime-local" className={inputCls} value={f.ends_at} onChange={(e) => setF({ ...f, ends_at: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="checkbox checkbox-sm" checked={f.is_published} onChange={(e) => setF({ ...f, is_published: e.target.checked })} />{L("প্রকাশ করুন", "Publish")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="checkbox checkbox-sm" checked={f.notify_users} onChange={(e) => setF({ ...f, notify_users: e.target.checked })} />{L("সম্মতি দেওয়া ব্যবহারকারীদের নোটিফিকেশন পাঠান", "Notify opted-in users")}</label>
        <Button type="submit" className="sm:col-span-2">{L("যোগ করুন", "Add")}</Button>
      </form>
      <ul className="mt-4 divide-y divide-gray-100 text-sm dark:divide-slate-700">
        {rows.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
            <div className="flex-1"><p className="font-medium">{a.title_bn}</p><p className="text-xs text-gray-500">{fmt(a.starts_at)} {a.notified_at && `· ${L("পাঠানো", "notified")} ${fmt(a.notified_at)}`}</p></div>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" className="toggle toggle-primary toggle-xs" checked={a.is_published} onChange={(e) => upd(a.id, { is_published: e.target.checked })} />{L("প্রকাশিত", "Published")}</label>
            <Button variant="ghost" className="!min-h-0 text-red-600" onClick={async () => { await supabase.from("announcements").delete().eq("id", a.id); reload(); }}>✕</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Ramadan() {
  const { isSuperAdmin } = useNamaz();
  const L = useL();
  const [settings, saveSetting] = usePlatform();
  const [r, setR] = useState(null);
  useEffect(() => setR(settings.ramadan || { enabled: false, start_date: null, end_date: null }), [settings]);
  if (!r) return null;
  return (
    <Card>
      <SectionTitle>{L("রমজান সেটিংস", "Ramadan settings")}</SectionTitle>
      <p className="mb-3 text-xs text-gray-500">{L("চাঁদ দেখার উপর নির্ভর করে তারিখ ঠিক করুন। এই সময়ে সাহরি/ইফতার রিমাইন্ডার চালু থাকে (যারা চালু করেছেন)।", "Set the dates by local moon sighting. Sehri/Iftar reminders run in this window for users who enabled them.")}</p>
      <Toggle label={L("রমজান মোড চালু", "Ramadan mode enabled")} checked={r.enabled} onChange={(v) => setR({ ...r, enabled: v })} disabled={!isSuperAdmin} />
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <Field label={L("শুরু", "Start")}><input type="date" className={inputCls} value={r.start_date || ""} onChange={(e) => setR({ ...r, start_date: e.target.value || null })} disabled={!isSuperAdmin} /></Field>
        <Field label={L("শেষ", "End")}><input type="date" className={inputCls} value={r.end_date || ""} onChange={(e) => setR({ ...r, end_date: e.target.value || null })} disabled={!isSuperAdmin} /></Field>
      </div>
      <Button className="mt-3" disabled={!isSuperAdmin} onClick={() => { if (r.enabled && (!r.start_date || !r.end_date || r.end_date < r.start_date)) return toast.error(L("সঠিক তারিখ দিন", "Enter a valid date range")); saveSetting("ramadan", r, true); }}>{L("সংরক্ষণ", "Save")}</Button>
    </Card>
  );
}

// ---------------------------------------------------------------- Platform: branding, security, backup, audit
function Platform() {
  const { supabase, isSuperAdmin } = useNamaz();
  const L = useL();
  const [settings, saveSetting] = usePlatform();
  const [b, setB] = useState(null);
  const [sec, setSec] = useState(null);
  const [audit, setAudit] = useState([]);
  useEffect(() => { setB(settings.branding || {}); setSec(settings.security || {}); }, [settings]);
  useEffect(() => {
    if (!isSuperAdmin) return;
    supabase.from("admin_audit_logs").select("*").order("created_at", { ascending: false }).limit(100).then(({ data }) => setAudit(data || []));
  }, [supabase, isSuperAdmin]);
  if (!b || !sec) return null;
  return (
    <>
      <Card>
        <SectionTitle>{L("ব্র্যান্ডিং", "Branding")}</SectionTitle>
        <div className="grid gap-3 sm:grid-cols-3">
          {["bn", "en", "ar"].map((l) => <Field key={l} label={`Portal name (${l})`}><input className={inputCls} disabled={!isSuperAdmin} value={b[`portal_name_${l}`] || ""} onChange={(e) => setB({ ...b, [`portal_name_${l}`]: e.target.value })} /></Field>)}
        </div>
        <Button className="mt-3" disabled={!isSuperAdmin} onClick={() => saveSetting("branding", b, true)}>{L("সংরক্ষণ", "Save")}</Button>
        <p className="mt-2 text-xs text-gray-500">{L("সাইটের লোগো ও রঙ পুরনো অ্যাডমিন প্যানেল (/admin) থেকেই নিয়ন্ত্রিত হয়।", "The site logo and colours stay managed in the existing admin panel (/admin).")}</p>
      </Card>
      <Card>
        <SectionTitle>{L("নিরাপত্তা ও ব্যাকআপ", "Security & backup")}</SectionTitle>
        <ul className="list-disc space-y-1 ps-5 text-sm text-gray-700 dark:text-slate-300">
          <li>{L("সব টেবিলে Row Level Security চালু; প্রত্যেক ব্যবহারকারী শুধু নিজের তথ্য দেখতে পান।", "Row Level Security is on for every portal table; users only see their own data.")}</li>
          <li>{L("ভূমিকা ডাটাবেসে রাখা; সুপার অ্যাডমিন একজনই, এবং কেউ নিজেকে পদোন্নতি দিতে পারেন না।", "Roles live in the database; there is one super admin and nobody can promote themselves.")}</li>
          <li>{L("সাইন-আপ চালু/বন্ধ ও ইমেইল যাচাই Supabase Dashboard → Authentication থেকে কার্যকর হয়।", "Sign-up on/off and email confirmation are enforced in Supabase Dashboard → Authentication.")}</li>
          <li>{L("ব্যাকআপ", "Backups")}: {settings.backup?.provider} — {settings.backup?.notes}</li>
        </ul>
        <div className="mt-3 divide-y divide-gray-100 dark:divide-slate-700">
          <Toggle label={L("নতুন সাইন-আপ অনুমোদিত (রেকর্ড)", "Allow new sign-ups (record)")} disabled={!isSuperAdmin} checked={sec.allow_signups !== false} onChange={(v) => { const n = { ...sec, allow_signups: v }; setSec(n); saveSetting("security", n); }} />
          <Toggle label={L("ইমেইল যাচাই বাধ্যতামূলক (রেকর্ড)", "Require email verification (record)")} disabled={!isSuperAdmin} checked={sec.require_email_verification !== false} onChange={(v) => { const n = { ...sec, require_email_verification: v }; setSec(n); saveSetting("security", n); }} />
        </div>
      </Card>
      {isSuperAdmin && (
        <Card>
          <SectionTitle>{L("অ্যাডমিন অডিট লগ", "Admin audit log")}</SectionTitle>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-xs">
              <thead><tr className="text-gray-500"><th className="p-2 text-start">Time</th><th className="p-2 text-start">Actor</th><th className="p-2 text-start">Action</th><th className="p-2 text-start">Target</th><th className="p-2 text-start">Details</th></tr></thead>
              <tbody>{audit.map((a) => (
                <tr key={a.id} className="border-t border-gray-100 dark:border-slate-700">
                  <td className="p-2">{fmt(a.created_at)}</td><td className="p-2">{a.actor_email}</td><td className="p-2">{a.action}</td><td className="p-2">{a.target_table}{a.target_id ? ` · ${String(a.target_id).slice(0, 8)}` : ""}</td>
                  <td className="max-w-[240px] truncate p-2" title={JSON.stringify(a.details)}>{a.details ? JSON.stringify(a.details) : ""}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

const AdminDashboard = () => {
  const { t, isSuperAdmin, isAdmin } = useNamaz();
  const L = useL();
  const allTabs = [
    ["", L("সারসংক্ষেপ", "Overview")], ["users", L("ব্যবহারকারী", "Users")], ["prayer", L("নামাজ ও হিসাব", "Prayer & calculation")], ["waqt-calendar", L("ওয়াক্ত ক্যালেন্ডার", "Waqt calendar")], ["mosques", L("মসজিদ ও জামাত", "Mosques & jamaat")], ["jamaat-calendar", L("জামাত ক্যালেন্ডার", "Jamaat calendar")],
    ["notifications", L("নোটিফিকেশন ও শিডিউলার", "Notifications & scheduler")], ["templates", L("টেমপ্লেট", "Templates")],
    ["announcements", L("ঘোষণা", "Announcements")], ["ramadan", L("রমজান", "Ramadan")], ["platform", L("প্ল্যাটফর্ম ও নিরাপত্তা", "Platform & security")],
  ];
  // Mosque managers only see their mosques' times and calendar.
  const tabs = isAdmin ? allTabs : allTabs.filter(([k]) => k === "mosques" || k === "jamaat-calendar");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">{t("navAdmin")} {isSuperAdmin ? <span className="ms-2 rounded-full bg-[#C9A227] px-2 py-0.5 text-xs text-white">super_admin</span> : isAdmin ? <span className="ms-2 rounded-full bg-blue-100 px-2 py-0.5 text-xs text-blue-700">admin</span> : <span className="ms-2 rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-700">{L("মসজিদ ব্যবস্থাপক", "mosque manager")}</span>}</h2>
      </div>
      <nav className="flex flex-wrap gap-1 border-b border-gray-200 pb-2 dark:border-slate-700">
        {tabs.map(([to, label]) => (
          <NavLink key={to} to={to ? `/namaz/admin/${to}` : "/namaz/admin"} end
            className={({ isActive }) => `rounded-lg px-3 py-1.5 text-sm ${isActive ? "bg-[#C9A227] text-white" : "hover:bg-gray-100 dark:hover:bg-slate-800"}`}>{label}</NavLink>
        ))}
      </nav>
      <div className="space-y-4">
        {!isAdmin ? (
          <Routes>
            <Route path="jamaat-calendar" element={<JamaatCalendarAdmin />} />
            <Route path="*" element={<Mosques />} />
          </Routes>
        ) : (
        <Routes>
          <Route index element={<Overview />} />
          <Route path="users" element={<Users />} />
          <Route path="prayer" element={<Prayer />} />
          <Route path="waqt-calendar" element={<WaqtCalendarAdmin />} />
          <Route path="mosques" element={<><Mosques /><JamaatRuleAdmin /><AdhanAdmin /></>} />
          <Route path="jamaat-calendar" element={<JamaatCalendarAdmin />} />
          <Route path="notifications" element={<NotificationsAdmin />} />
          <Route path="templates" element={<Templates />} />
          <Route path="announcements" element={<Announcements />} />
          <Route path="ramadan" element={<Ramadan />} />
          <Route path="platform" element={<Platform />} />
        </Routes>
        )}
      </div>
    </div>
  );
};

export default AdminDashboard;
