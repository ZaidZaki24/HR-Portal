import { LoadError, NoAccess, PageHeader } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { canSee } from "@/lib/nav";
import { getSession } from "@/lib/session";
import { rowId } from "@/lib/settings";

import { SettingsTable } from "./settings-table";

/**
 * Run-time settings (CPO: DM-09, R-07). One list; opening a row shows what
 * the setting does, its history and, for the CPO, a change form. The open
 * row is in the URL (?open=), so its history is read here with the list and
 * both refresh together after a change.
 */
export default async function SettingsPage(props: PageProps<"/settings">) {
  const session = await getSession();
  if (
    session.state !== "signed-in" ||
    !canSee("settings", session.me, session.devPeople !== null)
  ) {
    return <NoAccess />;
  }
  const { open } = await props.searchParams;
  const api = await apiClient();
  const { data: rows } = await api.GET("/api/v1/settings");
  if (!rows) {
    return <LoadError title="Settings could not be loaded" />;
  }
  const openRow = rows.find((row) => rowId(row) === open) ?? null;
  const history = openRow
    ? ((
        await api.GET("/api/v1/settings/{key}/history", {
          params: {
            path: { key: openRow.key },
            query: { scope_ref: openRow.scope_ref },
          },
        })
      ).data ?? [])
    : [];

  return (
    <>
      <PageHeader
        title="Settings"
        description="Values changed while the system runs. Only the CPO changes them; every change needs a reason and is kept."
      />
      <SettingsTable
        rows={rows}
        openId={openRow ? rowId(openRow) : null}
        history={history}
      />
    </>
  );
}
