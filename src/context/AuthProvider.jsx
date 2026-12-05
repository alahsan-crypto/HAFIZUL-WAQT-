/* eslint-disable react/prop-types, react-refresh/only-export-components */
import { createContext, useEffect, useState } from "react";
import { getSupabaseClient } from "../supabaseClient";

/**
 * Website-wide sign-in state, backed only by Supabase Auth (the same account as
 * the Namaz portal: /namaz/login, /namaz/register). The old password store in
 * site_settings was removed. Admin status comes only from the database
 * (is_admin()), never from an email address or a value stored in the browser.
 */
export const AuthContext = createContext(null);

const LEGACY_STORAGE_KEY = "ahf_user_session";

export const isAdminUser = (user) => user?.role === "super_admin";

const toAppUser = (sUser, role = "user") => {
  const email = (sUser.email || "").toLowerCase().trim();
  const meta = sUser.user_metadata || {};
  return {
    id: sUser.id,
    email,
    displayName: meta.full_name || meta.name || email.split("@")[0],
    photoURL: meta.avatar_url || meta.picture || "",
    role,
  };
};

const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let subscription = null;
    // Sessions of the removed password login are no longer valid.
    try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch { /* ignore */ }

    const apply = async (supabase, session) => {
      if (!session?.user) {
        if (active) setUser(null);
        return;
      }
      let role = "user";
      try {
        const { data, error } = await supabase.rpc("is_admin");
        if (!error && data === true) role = "super_admin";
      } catch { /* not admin */ }
      if (active) setUser(toAppUser(session.user, role));
      supabase.rpc("claim_welcome_email").then(() => {}, () => {});
    };

    (async () => {
      try {
        const supabase = await getSupabaseClient();
        if (!supabase) return;
        const { data } = await supabase.auth.getSession();
        await apply(supabase, data?.session);
        const listener = supabase.auth.onAuthStateChange((event, session) => {
          if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
            apply(supabase, session);
          }
        });
        subscription = listener?.data?.subscription;
      } catch (err) {
        console.warn("Supabase auth init warning:", err);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, []);

  const signOutUser = async () => {
    try {
      const supabase = await getSupabaseClient();
      if (supabase) await supabase.auth.signOut();
    } catch (e) {
      console.warn("Supabase signout warning:", e);
    }
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, signOutUser, isAdmin: isAdminUser(user) }}>
      {children}
    </AuthContext.Provider>
  );
};

export default AuthProvider;
