/* eslint-disable react/prop-types */
import { useContext } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { AuthContext, isAdminUser } from "../context/AuthProvider";

const AdminRoute = ({ children }) => {
  const { user, loading, signOutUser } = useContext(AuthContext);
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-[50vh] min-w-full items-center justify-center">
        <span className="loading loading-dots loading-lg text-primary"></span>
      </div>
    );
  }

  if (!user) {
    return <Navigate to={`/namaz/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  }

  if (!isAdminUser(user)) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-gray-900">অ্যাডমিন অনুমতি নেই</h1>
        <p className="mt-3 text-gray-600">
          আপনি <strong>{user.email}</strong> দিয়ে লগইন করেছেন। সাইট অ্যাডমিন প্যানেল শুধু সুপার অ্যাডমিন অ্যাকাউন্টের জন্য।
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link to="/namaz" className="btn bg-primary text-white border-none hover:bg-blue-600">HAFIZUL WAQT-এ যান</Link>
          <button type="button" onClick={signOutUser} className="btn btn-outline border-primary text-primary">অন্য অ্যাকাউন্টে লগইন</button>
        </div>
      </div>
    );
  }

  return children;
};

export default AdminRoute;
