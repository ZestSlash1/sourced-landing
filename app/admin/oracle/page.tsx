import { redirect } from "next/navigation";
import AdminShell from "../admin-shell";
import OracleConsole from "./oracle-console";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getTeamSnapshot } from "@/lib/agents/state-store";
import { getOracleTelemetry, getPendingOracleCommands } from "@/lib/oracle/store";
import { createEmptyTelemetry } from "@/lib/oracle/types";

export const dynamic = "force-dynamic";

export default async function AdminOraclePage() {
  const check = await requireAdmin();
  if (check.ok === false && check.status === 401) redirect("/admin/login");
  if (check.ok === false) {
    return (
      <AdminShell active="/admin/oracle">
        <p>Signed in, but this account isn&apos;t an admin.</p>
      </AdminShell>
    );
  }

  const [telemetry, pendingCommands, teamSnapshot] = await Promise.all([
    getOracleTelemetry().catch(() => createEmptyTelemetry()),
    getPendingOracleCommands().catch(() => []),
    getTeamSnapshot(),
  ]);

  return (
    <AdminShell active="/admin/oracle">
      <OracleConsole
        initial={{
          telemetry,
          pendingCommands,
          teamSnapshot,
        }}
      />
    </AdminShell>
  );
}
