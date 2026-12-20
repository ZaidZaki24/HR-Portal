import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Lock, Mail, Trash2, UserPlus } from "lucide-react";
import { api } from "../../api.js";
import { Avatar, Card, CardHeader, ErrorState, LoadingState, Pill, gridVariants } from "./ui.jsx";
import { fmtWhen } from "./derive.js";

const ROLE_TONE = { group_po: "ember", hrbp: "zinc", er: "amber" };
const ROLE_HELP = {
  group_po: "Sees every interview and manages access.",
  hrbp: "Sees interviews of their entities only.",
  er: "Sees disclosures (harassment, ethics, safety) only, never the HR record."
};

/* The Access tab. Group P&O gives anyone a role; an HRBP adds HRBPs for their own
   entities, "just like them". The people in ADMIN_EMAILS are built-in and only IT
   can change them. */
export default function AdminAccess({ token }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [entities, setEntities] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { tone: "ok" | "error", text }
  const [confirming, setConfirming] = useState(null);

  function load() {
    return api
      .adminAccess(token)
      .then(d => {
        setData(d);
        setLoadError("");
        setRole(r => r || (d.roles[0] && d.roles[0].key) || "hrbp");
        if (d.myRole === "hrbp") setEntities(e => e || d.myEntities.join(", "));
      })
      .catch(e => setLoadError(e.message || "Couldn't load who has access."));
  }
  useEffect(() => {
    load();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const domains = (data && data.domains) || ["jazz.com.pk"];

  async function add(e) {
    e.preventDefault();
    const address = email.trim().toLowerCase();
    if (!address) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.adminGrantAccess(token, { email: address, role, entityCodes: role === "hrbp" ? entities : [] });
      setEmail("");
      setMessage({
        tone: "ok",
        text: `${address} now has ${res.user.roleLabel} access${res.user.entityCodes.length ? ` for ${res.user.entityCodes.join(", ")}` : ""}.${res.notified ? " We've emailed them how to sign in." : ""}`
      });
      await load();
    } catch (e2) {
      setMessage({ tone: "error", text: e2.message || "Couldn't give access." });
    } finally {
      setBusy(false);
    }
  }

  async function remove(address) {
    setBusy(true);
    setMessage(null);
    try {
      await api.adminRemoveAccess(token, address);
      setConfirming(null);
      setMessage({ tone: "ok", text: `${address} no longer has access. Their session has ended.` });
      await load();
    } catch (e) {
      setMessage({ tone: "error", text: e.message || "Couldn't remove access." });
    } finally {
      setBusy(false);
    }
  }

  if (loadError && !data) return <ErrorState title="Couldn't load who has access" message={loadError} />;
  if (!data) return <LoadingState label="Loading access…" />;

  return (
    <motion.div variants={gridVariants} initial="hidden" animate="show" className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <Card lift={false}>
        <CardHeader
          eyebrow="Access"
          title={`${data.users.length} people can open this console`}
          subtitle="Each signs in with a one-time code emailed to their own address, and sees only what their role allows."
        />
        <ul className="divide-y divide-slate-100">
          {data.users.map(u => {
            const self = u.email === data.me;
            return (
              <li key={u.email} className="flex items-center gap-3 py-3.5">
                <Avatar name={u.name} tone={u.builtIn ? "ember" : "zinc"} size="h-10 w-10 text-xs" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-zinc-800">
                    <span className="truncate">{u.name}</span>
                    <Pill tone={ROLE_TONE[u.role] || "zinc"} title={ROLE_HELP[u.role]}>{u.roleLabel}</Pill>
                    {u.entityCodes.map(c => (
                      <Pill key={c} tone="zinc">{c}</Pill>
                    ))}
                    {self && <Pill tone="emerald">You</Pill>}
                    {u.builtIn && (
                      <Pill tone="zinc" title="Set in Jazzmin's settings (ADMIN_EMAILS); only IT can change it">
                        <Lock size={10} /> Built-in
                      </Pill>
                    )}
                  </p>
                  <p className="truncate text-xs text-zinc-500">{u.email}</p>
                  {!u.builtIn && u.addedBy && (
                    <p className="text-[11px] text-zinc-400">
                      Added by {u.addedBy}
                      {u.addedAt ? ` · ${fmtWhen(u.addedAt)}` : ""}
                    </p>
                  )}
                </div>
                {u.canManage &&
                  (confirming === u.email ? (
                    <span className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => remove(u.email)}
                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
                      >
                        Remove
                      </button>
                      <button type="button" onClick={() => setConfirming(null)} className="text-xs font-medium text-zinc-500 hover:text-zinc-900">
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirming(u.email)}
                      className="shrink-0 rounded-lg p-2 text-zinc-400 transition hover:bg-rose-50 hover:text-rose-600"
                      title={`Remove ${u.email}`}
                      aria-label={`Remove ${u.email}`}
                    >
                      <Trash2 size={16} />
                    </button>
                  ))}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card lift={false} className="h-fit">
        <CardHeader
          title={data.myRole === "hrbp" ? "Add an HRBP" : "Give someone access"}
          subtitle={data.myRole === "hrbp" ? "A colleague who should see your entities' exit interviews." : "Choose what they should see."}
        />
        <form onSubmit={add} noValidate className="grid gap-4">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-zinc-400">Official email</span>
            <span className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white/70 px-3.5 py-3 transition focus-within:border-zinc-900">
              <Mail size={16} className="shrink-0 text-zinc-400" />
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder={`name@${domains[0]}`}
                aria-label="Official email"
                className="w-full bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus-visible:ring-0 focus-visible:ring-offset-0"
              />
            </span>
          </label>
          {data.roles.length > 1 && (
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-zinc-400">Role</span>
              <select
                value={role}
                onChange={e => setRole(e.target.value)}
                aria-label="Role"
                className="w-full rounded-xl border border-slate-200 bg-white/70 px-3 py-3 text-sm text-zinc-900 outline-none focus:border-zinc-900"
              >
                {data.roles.map(r => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </select>
              <span className="mt-1.5 block text-xs text-zinc-400">{ROLE_HELP[role]}</span>
            </label>
          )}
          {role === "hrbp" && (
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-zinc-400">Entities</span>
              <input
                type="text"
                value={entities}
                onChange={e => setEntities(e.target.value)}
                placeholder="JAZZCASH, JAZZ_MOBILE"
                aria-label="Entities"
                className="w-full rounded-xl border border-slate-200 bg-white/70 px-3.5 py-3 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-zinc-900"
              />
              <span className="mt-1.5 block text-xs text-zinc-400">
                {data.myRole === "hrbp" ? `Your entities: ${data.myEntities.join(", ")}` : "Comma-separated, as in the HR data."}
              </span>
            </label>
          )}
          <button
            disabled={busy || !email.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <UserPlus size={16} /> {busy ? "Saving…" : "Give access"}
          </button>
        </form>
        {message && (
          <p
            role={message.tone === "error" ? "alert" : "status"}
            className={`mt-4 rounded-xl px-3.5 py-2.5 text-sm font-medium ${
              message.tone === "error" ? "bg-rose-50 text-rose-600" : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {message.text}
          </p>
        )}
        <p className="mt-4 text-xs leading-relaxed text-zinc-400">
          Only {domains.map(d => `@${d}`).join(", ")} addresses. Changes apply on the person's next click. Interviews are linked to an entity once
          HR data is imported; until then only Group P&O sees them.
        </p>
      </Card>
    </motion.div>
  );
}
