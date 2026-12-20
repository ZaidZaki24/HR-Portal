import { AdminShell } from "@/components/admin/AdminShell";
import { requireAdmin } from "@/lib/session";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  return (
    <AdminShell name={admin.name} initials={admin.avatarInitials}>
      {children}
    </AdminShell>
  );
}
