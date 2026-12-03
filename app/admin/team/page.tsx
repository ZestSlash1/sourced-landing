import { redirect } from "next/navigation";
import { getTeamSnapshot } from "@/lib/agents/state-store";
import { requireAdmin } from "@/lib/auth/require-admin";
import AdminShell from "../admin-shell";
import TeamConsole from "./team-console";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function AdminTeamPage() {
  const check = await requireAdmin();

  if (check.ok === false && check.status === 401) {
    redirect("/admin/login");
  }

  if (check.ok === false) {
    return (
      <AdminShell active="/admin/team">
        <p>Signed in, but this account isn&apos;t an admin.</p>
      </AdminShell>
    );
  }

  const snapshot = await getTeamSnapshot();

  return (
    <AdminShell active="/admin/team">
      <TeamConsole initial={snapshot} />
    </AdminShell>
  );
}
