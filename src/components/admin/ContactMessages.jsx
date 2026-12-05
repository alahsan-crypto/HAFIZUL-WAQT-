import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { getSupabaseClient } from "../../supabaseClient";

const fmt = (iso) => {
  try {
    return new Date(iso).toLocaleString("bn-BD", { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
};

// Admin inbox for messages sent from the public Contact page.
// Reading, marking and deleting are allowed by the database for admins only.
const ContactMessages = () => {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const sb = await getSupabaseClient();
      if (!sb) throw new Error("ডাটাবেস সংযোগ পাওয়া যায়নি।");
      const { data, error: err } = await sb
        .from("contact_messages")
        .select("id, name, email, phone, message, is_read, created_at")
        .order("created_at", { ascending: false })
        .limit(200);
      if (err) throw err;
      setItems(data || []);
    } catch (e) {
      setError(e.message || "বার্তা আনা যায়নি।");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const setRead = async (id, is_read) => {
    const sb = await getSupabaseClient();
    const { error: err } = await sb.from("contact_messages").update({ is_read }).eq("id", id);
    if (err) return toast.error("আপডেট হয়নি: " + err.message);
    setItems((list) => list.map((m) => (m.id === id ? { ...m, is_read } : m)));
  };

  const remove = async (id) => {
    if (!window.confirm("এই বার্তাটি স্থায়ীভাবে মুছে ফেলবেন?")) return;
    const sb = await getSupabaseClient();
    const { error: err } = await sb.from("contact_messages").delete().eq("id", id);
    if (err) return toast.error("মুছা যায়নি: " + err.message);
    setItems((list) => list.filter((m) => m.id !== id));
    toast.success("বার্তা মুছে ফেলা হয়েছে।");
  };

  const unread = items.filter((m) => !m.is_read).length;
  const shown = filter === "unread" ? items.filter((m) => !m.is_read) : items;

  return (
    <section className="bg-white p-6 sm:p-8 rounded-2xl shadow-sm border border-gray-100 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">১০. যোগাযোগের বার্তা</h2>
          <p className="text-sm text-gray-500">যোগাযোগ পাতা থেকে পাঠানো বার্তা। মোট {items.length}টি, অপঠিত {unread}টি।</p>
        </div>
        <div className="flex gap-2">
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className="select select-bordered select-sm" aria-label="বার্তা ফিল্টার">
            <option value="all">সব বার্তা</option>
            <option value="unread">শুধু অপঠিত</option>
          </select>
          <button type="button" onClick={load} className="btn btn-sm btn-outline border-primary text-primary">রিফ্রেশ</button>
        </div>
      </div>

      {loading && <p className="text-sm text-gray-500">বার্তা লোড হচ্ছে…</p>}
      {!loading && error && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          {error} <span className="block mt-1 text-xs">ডাটাবেসে <code>contact_messages</code> মাইগ্রেশন চালানো হয়েছে কি না দেখুন (README দেখুন)।</span>
        </div>
      )}
      {!loading && !error && shown.length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
          {filter === "unread" ? "কোনো অপঠিত বার্তা নেই।" : "এখনো কোনো বার্তা আসেনি।"}
        </p>
      )}

      <ul className="space-y-3">
        {shown.map((m) => (
          <li key={m.id} className={`rounded-xl border p-4 ${m.is_read ? "border-gray-200" : "border-primary bg-emerald-50/40"}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-gray-900">
                  {m.name} {!m.is_read && <span className="ms-2 rounded-full bg-primary px-2 py-0.5 text-xs text-white">নতুন</span>}
                </p>
                <p className="text-xs text-gray-500">
                  <a href={`mailto:${m.email}`} className="text-primary hover:underline">{m.email}</a>
                  {m.phone && <> · <a href={`tel:${m.phone}`} className="hover:underline">{m.phone}</a></>}
                  {" · "}{fmt(m.created_at)}
                </p>
              </div>
              <div className="flex gap-2">
                <a href={`mailto:${m.email}?subject=${encodeURIComponent("আপনার বার্তার উত্তর")}`} className="btn btn-xs bg-primary text-white border-none">উত্তর দিন</a>
                <button type="button" onClick={() => setRead(m.id, !m.is_read)} className="btn btn-xs btn-outline border-primary text-primary">
                  {m.is_read ? "অপঠিত করুন" : "পঠিত করুন"}
                </button>
                <button type="button" onClick={() => remove(m.id)} className="btn btn-xs btn-ghost text-gray-600">মুছুন</button>
              </div>
            </div>
            <p className="mt-3 whitespace-pre-wrap text-sm text-gray-700">{m.message}</p>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default ContactMessages;
