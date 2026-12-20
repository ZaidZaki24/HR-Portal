import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { api, setSsoToken } from "./api.js";
import { nucleusProblem } from "./nucleus.js";
import "./styles.css";

const root = createRoot(document.getElementById("root"));

/* The single sign-on landing: Nucleus opens /sso?t=<token>. We exchange it for a
   Jazzmin session and send the person on — admins to the console, everyone else
   to their interview — with no second sign-in. */
async function handleSso() {
  root.render(
    <div style={{ minHeight: "100svh", display: "grid", placeItems: "center",
      fontFamily: "system-ui, sans-serif", color: "#4a2a52", background: "#faf7fb" }}>
      <p>Signing you in…</p>
    </div>
  );
  const t = new URLSearchParams(window.location.search).get("t");
  try {
    const res = await api.exchangeSso(t);
    if (res.role === "admin") {
      sessionStorage.setItem("jw_admin_token", res.token);
      setSsoToken("");            // an admin, not an interviewee
      window.location.replace("/admin");
    } else {
      setSsoToken(res.token);     // an employee session for the interview
      window.location.replace("/");
    }
  } catch (e) {
    setSsoToken("");
    // Back to the Nucleus hub, which explains it (there's no sign-in here).
    window.location.replace(nucleusProblem("failed"));
  }
}

if (window.location.pathname === "/sso") {
  handleSso();
} else {
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
