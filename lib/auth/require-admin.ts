import "server-only";
import * as React from "react";
import { getSupabaseAuthServerClient } from "@/lib/supabase/auth-server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { recordSecurityIncident } from "@/lib/security/alerts";

export type AdminCheck = { ok: true } | { ok: false; status: 401 | 403 };

/**
 * Guard for admin-only route handlers. Call at the top of any admin route
 * once one exists (idea authoring, ingest trigger, evidence review) — this
 * replaces the old ADMIN_API_TOKEN bearer-token check, which never actually
 * shipped in this repo, so there's nothing else to remove.
 *
 * 401 = no signed-in Supabase session. 403 = signed in, but not in `admins`.
 */
const withRequestCache: <T extends (...args: never[]) => unknown>(fn: T) => T =
  typeof React.cache === "function" ? React.cache : (fn) => fn;

export const requireAdmin = withRequestCache(async function requireAdmin(): Promise<AdminCheck> {
  const authClient = getSupabaseAuthServerClient();
  const {
    data: { user },
  } = await authClient.auth.getUser();

  if (!user) return { ok: false, status: 401 };

  // admins has RLS enabled with no policies, so even an authenticated
  // non-admin session can't read it directly — the service-role client is
  // required here, same as every other write/privileged read in this app.
  const service = getSupabaseServerClient();
  const { data: admin, error } = await service
    .from("admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) throw new Error(`requireAdmin: ${error.message}`);
  if (!admin) {
    await recordSecurityIncident({
      type: "admin_unauthorized_access",
      message: `Unauthorized attempt to access admin interface by user ${user.id} (${user.email ?? "no email"})`,
      metadata: { userId: user.id, email: user.email },
    }).catch(() => {});
    return { ok: false, status: 403 };
  }

  return { ok: true };
});
