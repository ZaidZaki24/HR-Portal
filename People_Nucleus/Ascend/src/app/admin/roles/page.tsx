import { redirect } from "next/navigation";

/** Roles moved to the hosted Skills console (v2.0 A-41). */
export default function AdminRolesPage() {
  redirect("/admin/skills?tab=roles");
}
