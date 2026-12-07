import { redirect } from "next/navigation";
import { getTelegramStudioState } from "@/lib/agents/telegram-studio";
import { requireAdmin } from "@/lib/auth/require-admin";
import AdminShell from "../admin-shell";
import TelegramStudio from "./telegram-studio";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function AdminTelegramPage() {
  const check = await requireAdmin();

  if (check.ok === false && check.status === 401) {
    redirect("/admin/login");
  }

  if (check.ok === false) {
    return (
      <AdminShell active="/admin/telegram">
        <p>Signed in, but this account isn&apos;t an admin.</p>
      </AdminShell>
    );
  }

  const initial = await getTelegramStudioState();

  return (
    <AdminShell active="/admin/telegram" pendingCount={initial.pendingDrops.length}>
      <TelegramStudio initial={initial} />
    </AdminShell>
  );
}
