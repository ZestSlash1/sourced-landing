import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getOutreachOverview } from "@/lib/outreach/overview";
import AdminShell from "../admin-shell";
import OutreachConsole from "./outreach-console";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function AdminOutreachPage() {
  const check = await requireAdmin();

  if (check.ok === false && check.status === 401) {
    redirect("/admin/login");
  }

  if (check.ok === false) {
    return (
      <AdminShell active="/admin/outreach">
        <p>Signed in, but this account isn&apos;t an admin.</p>
      </AdminShell>
    );
  }

  const initial = await getOutreachOverview();

  return (
    <AdminShell active="/admin/outreach">
      <OutreachConsole initial={initial} />
    </AdminShell>
  );
}
