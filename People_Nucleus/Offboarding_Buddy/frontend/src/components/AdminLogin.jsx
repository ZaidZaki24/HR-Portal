import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, KeyRound, Mail, ShieldCheck } from "lucide-react";
import { api } from "../api.js";
import { GlassField } from "./admin/ui.jsx";
import BrandMark from "./BrandMark.jsx";

const fieldCls =
  "flex items-center gap-2.5 rounded-xl border border-white/80 bg-white/50 px-3.5 py-3 transition focus-within:border-zinc-900 focus-within:bg-white/80";
const inputCls =
  "w-full bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus-visible:ring-0 focus-visible:ring-offset-0";
const primaryCls =
  "group mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60";
const step = {
  initial: { opacity: 0, x: 12 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -12 },
  transition: { duration: 0.2 }
};

/* Two steps: the admin's work email, then the 6-digit code emailed to it. The
   server only emails addresses on its admin list but answers the same for any
   address, so this screen never says whether an address is an admin. */
export default function AdminLogin({ config, notice, onLogin }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef(null);
  const minutes = (config && config.codeMinutes) || 10;
  const emailReady = !config || config.emailReady !== false;

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const t = setTimeout(() => setResendIn(s => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  async function sendCode(address) {
    setLoading(true);
    setError("");
    try {
      const res = await api.adminRequestCode(address);
      setSentTo(address);
      setCode("");
      setResendIn(Math.round((res.resendAfterMs || 60000) / 1000));
      setTimeout(() => codeRef.current && codeRef.current.focus(), 50);
    } catch (e) {
      setError(e.message || "Couldn't send the code. Try again.");
    } finally {
      setLoading(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (loading) return;
    if (!sentTo) {
      const address = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return setError("Enter your work email address.");
      return sendCode(address);
    }
    const digits = code.replace(/\D/g, "");
    if (digits.length !== 6) return setError("Enter the 6-digit code from the email.");
    setLoading(true);
    setError("");
    try {
      const res = await api.adminVerifyCode(sentTo, digits);
      onLogin(res.token);
    } catch (e2) {
      setError(e2.message || "That code didn't work. Try again.");
      setCode("");
      if (codeRef.current) codeRef.current.focus();
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden p-4">
      <GlassField />

      <motion.form
        onSubmit={submit}
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="glass-pop relative z-10 w-full max-w-sm rounded-3xl p-8"
        noValidate
      >
        <BrandMark size="h-16 w-16" rounded="rounded-2xl" className="mx-auto" />
        <h1 className="mt-5 text-center text-2xl font-bold tracking-tight text-zinc-900">
          Jazzmin <span className="font-medium text-zinc-400">by JazzWorld</span>
        </h1>
        <p className="mt-1 text-center text-xs font-medium uppercase tracking-wider text-zinc-400">Admin console</p>

        {notice && (
          <p role="alert" className="mt-6 rounded-xl bg-rose-50/80 px-3.5 py-2.5 text-center text-sm font-medium text-rose-600">
            {notice}
          </p>
        )}
        {!emailReady && (
          <p role="alert" className="mt-6 rounded-xl bg-amber-50/90 px-3.5 py-2.5 text-center text-sm font-medium text-amber-700">
            Email isn't set up on the server yet, so sign-in codes can't be sent. Ask IT for Jazzmin's mail settings.
          </p>
        )}

        <AnimatePresence mode="wait" initial={false}>
          {!sentTo ? (
            <motion.div key="email" {...step}>
              <p className="mt-8 text-sm text-zinc-500">Enter your work email and we'll send you a one-time sign-in code.</p>
              <label className="mt-4 block">
                <span className="sr-only">Work email</span>
                <span className={fieldCls}>
                  <Mail size={16} className="shrink-0 text-zinc-400" />
                  <input
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="name@jazz.com.pk"
                    aria-label="Work email"
                    autoComplete="username"
                    autoFocus
                    className={inputCls}
                  />
                </span>
              </label>
              {error && <p className="mt-3 text-center text-sm font-medium text-rose-500">{error}</p>}
              <button disabled={loading || !emailReady} className={primaryCls}>
                {loading ? "Sending…" : "Email me a code"}
                {!loading && <ArrowRight size={16} className="transition group-hover:translate-x-0.5" />}
              </button>
            </motion.div>
          ) : (
            <motion.div key="code" {...step}>
              <p className="mt-8 text-sm text-zinc-500">
                If <span className="font-semibold text-zinc-700">{sentTo}</span> is an admin address, a 6-digit code is on its way.
                It works once and expires in {minutes} minutes.
              </p>
              <label className="mt-4 block">
                <span className="sr-only">Sign-in code</span>
                <span className={fieldCls}>
                  <KeyRound size={16} className="shrink-0 text-zinc-400" />
                  <input
                    ref={codeRef}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={7}
                    value={code}
                    onChange={e => setCode(e.target.value.replace(/[^\d ]/g, ""))}
                    placeholder="6-digit code"
                    aria-label="Sign-in code"
                    className={`${inputCls} ${code ? "tracking-[0.3em]" : ""}`}
                  />
                </span>
              </label>
              {error && <p className="mt-3 text-center text-sm font-medium text-rose-500">{error}</p>}
              <button disabled={loading} className={primaryCls}>
                {loading ? "Checking…" : "Open the console"}
                {!loading && <ArrowRight size={16} className="transition group-hover:translate-x-0.5" />}
              </button>
              <div className="mt-4 flex items-center justify-between text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setSentTo("");
                    setCode("");
                    setError("");
                  }}
                  className="inline-flex items-center gap-1 text-zinc-500 transition hover:text-zinc-900"
                >
                  <ArrowLeft size={13} /> Different email
                </button>
                <button
                  type="button"
                  disabled={resendIn > 0 || loading}
                  onClick={() => sendCode(sentTo)}
                  className="text-zinc-500 transition hover:text-zinc-900 disabled:cursor-not-allowed disabled:text-zinc-300"
                >
                  {resendIn > 0 ? `Send a new code in ${resendIn}s` : "Send a new code"}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <p className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-zinc-400">
          <ShieldCheck size={13} /> Confidential exit-interview data. Authorised HR staff only.
        </p>
      </motion.form>
    </div>
  );
}
