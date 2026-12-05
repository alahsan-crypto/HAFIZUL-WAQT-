/* eslint-disable react/prop-types */
import { Link, isRouteErrorResponse, useRouteError } from "react-router-dom";
import Footer from "../components/Footer";
import Navbar from "../components/Navbar";

// Used two ways: inside the layout for unknown addresses (embedded), and as the
// router's error page when a page crashes (then it draws its own navbar and footer).
const NotFound = ({ embedded = false }) => {
  const error = useRouteError();
  const isCrash = Boolean(error) && !(isRouteErrorResponse(error) && error.status === 404);
  if (isCrash) console.error(error);

  const body = (
    <section className="rounded-3xl bg-white border border-gray-100 shadow-sm my-6">
      <div className="py-12 px-4 mx-auto max-w-screen-sm text-center lg:py-20">
        <p className="mb-3 text-7xl tracking-tight font-extrabold lg:text-8xl text-primary">{isCrash ? "!" : "404"}</p>
        <h1 className="mb-3 text-2xl tracking-tight font-bold text-gray-900 md:text-3xl">
          {isCrash ? "দুঃখিত, পাতাটি খুলতে সমস্যা হয়েছে।" : "দুঃখিত, এই পাতাটি পাওয়া যায়নি।"}
        </h1>
        <p className="mb-6 text-gray-600">
          {isCrash
            ? "পাতাটি আবার লোড করে দেখুন। সমস্যা থাকলে যোগাযোগ পাতায় আমাদের জানান।"
            : "ঠিকানাটি ভুল হতে পারে অথবা পাতাটি সরিয়ে নেওয়া হয়েছে।"}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Link to="/" className="btn bg-primary hover:bg-emerald-600 text-white border-none">মূল পাতায় ফিরুন</Link>
          <Link to="/namaz" className="btn btn-outline border-primary text-primary hover:bg-primary hover:border-primary hover:text-white">আজকের নামাজের সময়</Link>
          {isCrash && (
            <button type="button" onClick={() => window.location.reload()} className="btn btn-ghost text-primary">আবার লোড করুন</button>
          )}
        </div>
      </div>
    </section>
  );

  if (embedded) return body;
  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <nav className="w-11/12 mx-auto py-2"><Navbar /></nav>
      <main className="flex-1 w-11/12 mx-auto max-w-6xl">{body}</main>
      <Footer />
    </div>
  );
};

export default NotFound;
