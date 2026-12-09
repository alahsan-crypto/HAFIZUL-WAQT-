import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "react-hot-toast";
import { RouterProvider } from "react-router-dom";
import AuthProvider from "./context/AuthProvider";
import { BrandingProvider } from "./context/BrandingContext";
import "./index.css";
import router from "./Router/Router.jsx";

// Remember for this session that the portal runs inside the Android app (start URL ?source=android),
// so Settings can offer the Android ringtone picker.
try {
  if (new URLSearchParams(window.location.search).get("source") === "android") sessionStorage.setItem("hw-android", "1");
} catch { /* storage blocked */ }

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrandingProvider>
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
    </BrandingProvider>
    <Toaster position="right-top" toastOptions={{ duration: 1500 }} />
  </StrictMode>
);
