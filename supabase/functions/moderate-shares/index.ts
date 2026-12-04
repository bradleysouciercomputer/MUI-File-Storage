import { withSupabase } from "npm:@supabase/server";
import { corsHeaders } from "npm:@supabase/supabase-js@2.120.0/cors";

const categories = new Set(["malware", "illegal", "harassment", "privacy", "sexual", "spam", "other"]);
const durations: Record<string, number> = { "24h": 24, "7d": 168, "30d": 720 };
const violationTypes = new Set([
  "warning", "sharing_suspension", "sharing_ban",
  "account_suspension", "account_ban",
]);
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

async function signedInUser(request: Request, ctx: any) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!token) return null;
  const { data, error } = await ctx.supabaseAdmin.auth.getUser(token);
  return error ? null : data?.user || null;
}

async function moderator(user: any, ctx: any) {
  if (!user) return false;
  const { data, error } = await ctx.supabaseAdmin
    .from("file_moderators").select("user_id").eq("user_id", user.id).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

function recommendedAction(count: number) {
  if (count <= 0) return "warning";
  if (count === 1) return "sharing_suspension_24h";
  if (count === 2) return "sharing_suspension_7d";
  if (count === 3) return "sharing_suspension_30d";
  if (count === 4) return "sharing_ban";
  if (count === 5) return "account_suspension_7d";
  return "account_ban";
}

function laterDate(currentValue: string | null | undefined, next: Date) {
  const current = currentValue ? new Date(currentValue) : null;
  return current && current.getTime() > next.getTime() ? current : next;
}

Deno.serve(withSupabase({ auth: "none" }, async (request: Request, ctx) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const body = await request.json();
    const action = typeof body?.action === "string" ? body.action : "";

    if (action === "submit-report") {
      const token = typeof body?.token === "string" ? body.token : "";
      const category = typeof body?.category === "string" ? body.category : "";
      const details = typeof body?.details === "string" ? body.details.trim() : "";
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return json({ error: "This share link is invalid or has been revoked." }, 404);
      if (!categories.has(category)) return json({ error: "Choose a valid report reason." }, 400);
      if (details.length > 1200) return json({ error: "Additional details must be 1,200 characters or fewer." }, 400);

      const { data: share, error: shareError } = await ctx.supabaseAdmin
        .from("file_shares").select("id, owner_id, file_id, created_at").eq("token", token).maybeSingle();
      if (shareError) throw shareError;
      if (!share) return json({ error: "This share link is invalid or has been revoked." }, 404);

      const { data: file, error: fileError } = await ctx.supabaseAdmin
        .from("user_files").select("id, user_id, name, size, mime_type")
        .eq("id", share.file_id).eq("user_id", share.owner_id).maybeSingle();
      if (fileError) throw fileError;
      if (!file) return json({ error: "This shared file is no longer available." }, 404);

      const { error } = await ctx.supabaseAdmin.from("file_reports").insert({
        share_id: share.id, file_id: file.id, owner_id: file.user_id, file_name: file.name,
        file_size: Number(file.size) || 0, mime_type: file.mime_type || "",
        share_created_at: share.created_at, category, details,
      });
      if (error?.code === "23505") return json({ error: "This share link has already been reported." }, 409);
      if (error) throw error;
      return json({ submitted: true }, 201);
    }

    const user = await signedInUser(request, ctx);
    if (!user) return json({ error: "Sign in is required. Your session may have expired." }, 401);

    if (action === "check-admin") {
      return json({ isModerator: await moderator(user, ctx) });
    }

    if (action === "list-my-blocks") {
      const { data, error } = await ctx.supabaseAdmin
        .from("file_sharing_blocks")
        .select("file_id, file_name, reason, blocked_at")
        .eq("owner_id", user.id)
        .order("blocked_at", { ascending: false });
      if (error) throw error;
      return json({
        blockedFileIds: (data || []).map((row: any) => row.file_id),
        blockedFiles: (data || []).map((row: any) => ({
          fileId: row.file_id,
          fileName: row.file_name,
          reason: row.reason,
          blockedAt: row.blocked_at,
        })),
      });
    }

    if (action === "my-moderation-info") {
      const [statusResult, actionResult, blockResult] = await Promise.all([
        ctx.supabaseAdmin.from("user_moderation_status")
          .select("sharing_suspended_until, sharing_banned_at, account_suspended_until, account_banned_at, status_reason, updated_at")
          .eq("user_id", user.id).maybeSingle(),
        ctx.supabaseAdmin.from("user_moderation_actions")
          .select("id, action_type, duration, ends_at, reason, created_at")
          .eq("user_id", user.id).order("created_at", { ascending: false }).limit(25),
        ctx.supabaseAdmin.from("file_sharing_blocks")
          .select("file_id, file_name, reason, blocked_at")
          .eq("owner_id", user.id).order("blocked_at", { ascending: false }),
      ]);
      if (statusResult.error) throw statusResult.error;
      if (actionResult.error) throw actionResult.error;
      if (blockResult.error) throw blockResult.error;
      const actions = actionResult.data || [];
      return json({
        status: statusResult.data || null,
        actions,
        confirmedViolations: actions.filter((entry: any) => violationTypes.has(entry.action_type)).length,
        blockedFiles: (blockResult.data || []).map((row: any) => ({
          fileId: row.file_id,
          fileName: row.file_name,
          reason: row.reason,
          blockedAt: row.blocked_at,
        })),
      });
    }

    if (action === "list-reports" || action === "review-report" || action === "moderate-account") {
      if (!(await moderator(user, ctx))) return json({ error: "You do not have moderator access." }, 403);
    }

    if (action === "list-reports") {
      const { data: reports, error } = await ctx.supabaseAdmin.from("file_reports")
        .select("id, file_id, owner_id, file_name, file_size, mime_type, category, details, status, created_at, reviewed_at, reviewed_by, moderator_notes")
        .order("created_at", { ascending: false }).limit(200);
      if (error) throw error;

      const ownerIds = [...new Set((reports || []).map((row: any) => row.owner_id).filter(Boolean))];
      if (!ownerIds.length) return json({ reports: [] });

      const [statusResult, actionResult] = await Promise.all([
        ctx.supabaseAdmin.from("user_moderation_status").select("*").in("user_id", ownerIds),
        ctx.supabaseAdmin.from("user_moderation_actions")
          .select("id, user_id, action_type, duration, ends_at, reason, related_report_id, moderator_id, created_at")
          .in("user_id", ownerIds).order("created_at", { ascending: false }).limit(500),
      ]);
      if (statusResult.error) throw statusResult.error;
      if (actionResult.error) throw actionResult.error;

      const emailEntries = await Promise.all(ownerIds.map(async (id: string) => {
        const { data } = await ctx.supabaseAdmin.auth.admin.getUserById(id);
        return [id, data?.user?.email || "Unknown or deleted account"];
      }));
      const emails = new Map(emailEntries as [string, string][]);
      const statuses = new Map((statusResult.data || []).map((row: any) => [row.user_id, row]));
      const actionsByOwner = new Map<string, any[]>();
      for (const entry of actionResult.data || []) {
        const current = actionsByOwner.get(entry.user_id) || [];
        current.push(entry);
        actionsByOwner.set(entry.user_id, current);
      }

      return json({
        reports: (reports || []).map((report: any) => {
          const history = actionsByOwner.get(report.owner_id) || [];
          const confirmed = history.filter((entry) => violationTypes.has(entry.action_type)).length;
          return {
            ...report,
            owner_email: emails.get(report.owner_id) || "Unknown or deleted account",
            account_status: statuses.get(report.owner_id) || null,
            moderation_history: history,
            confirmed_violations: confirmed,
            recommended_action: recommendedAction(confirmed),
          };
        }),
      });
    }

    if (action === "review-report") {
      const id = typeof body?.reportId === "string" ? body.reportId : "";
      const decision = body?.decision;
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Choose a valid report." }, 400);
      if (decision !== "dismiss" && decision !== "block") return json({ error: "Choose a valid moderation action." }, 400);

      const { data: report, error: findError } = await ctx.supabaseAdmin.from("file_reports")
        .select("id, file_id, owner_id, file_name, status").eq("id", id).maybeSingle();
      if (findError) throw findError;
      if (!report) return json({ error: "This report no longer exists." }, 404);
      if (report.status !== "pending") return json({ error: "This report has already been reviewed." }, 409);

      if (decision === "block") {
        const { error } = await ctx.supabaseAdmin.from("file_sharing_blocks").upsert({
          file_id: report.file_id, owner_id: report.owner_id, file_name: report.file_name,
          reason: "Blocked after a user report", blocked_by: user.id, blocked_at: new Date().toISOString(),
        }, { onConflict: "file_id" });
        if (error) throw error;
        const { error: revokeError } = await ctx.supabaseAdmin.from("file_shares").delete().eq("file_id", report.file_id);
        if (revokeError) throw revokeError;
      }

      const { data: updated, error } = await ctx.supabaseAdmin.from("file_reports")
        .update({
          status: decision === "block" ? "actioned" : "dismissed",
          reviewed_at: new Date().toISOString(), reviewed_by: user.id,
          moderator_notes: decision === "block" ? "File blocked from sharing." : "Report dismissed.",
        })
        .eq("id", id).eq("status", "pending").select("id, status, reviewed_at").maybeSingle();
      if (error || !updated) {
        console.error("Report status update failed:", error?.message);
        return json({ error: "The moderation action was applied, but the report status could not be updated." }, 500);
      }
      return json({ report: updated });
    }

    if (action === "moderate-account") {
      const targetId = typeof body?.userId === "string" ? body.userId : "";
      const actionType = typeof body?.actionType === "string" ? body.actionType : "";
      const duration = typeof body?.duration === "string" ? body.duration : "";
      const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
      const reportId = typeof body?.reportId === "string" ? body.reportId : null;

      if (!/^[0-9a-f-]{36}$/i.test(targetId)) return json({ error: "Choose a valid account." }, 400);
      if (!["warning", "sharing_suspension", "sharing_ban", "account_suspension", "account_ban", "restriction_lifted"].includes(actionType)) {
        return json({ error: "Choose a valid account moderation action." }, 400);
      }
      if (reason.length < 1 || reason.length > 1200) return json({ error: "Enter a reason of 1,200 characters or fewer." }, 400);
      if (["sharing_suspension", "account_suspension"].includes(actionType) && !durations[duration]) {
        return json({ error: "Choose a valid suspension length." }, 400);
      }
      if (reportId && !/^[0-9a-f-]{36}$/i.test(reportId)) return json({ error: "Choose a valid report." }, 400);
      if (targetId === user.id) return json({ error: "Moderators cannot apply account actions to themselves." }, 400);
      if (await moderator({ id: targetId }, ctx)) return json({ error: "Moderator accounts are protected from account sanctions." }, 409);

      const { data: targetData, error: targetError } = await ctx.supabaseAdmin.auth.admin.getUserById(targetId);
      if (targetError || !targetData?.user) return json({ error: "This account no longer exists." }, 404);
      if (reportId) {
        const { data: report, error: reportError } = await ctx.supabaseAdmin.from("file_reports")
          .select("id, owner_id").eq("id", reportId).maybeSingle();
        if (reportError) throw reportError;
        if (!report || report.owner_id !== targetId) return json({ error: "The selected report does not belong to this account." }, 400);
      }

      const { data: current, error: currentError } = await ctx.supabaseAdmin.from("user_moderation_status")
        .select("*").eq("user_id", targetId).maybeSingle();
      if (currentError) throw currentError;

      const now = new Date();
      const nowIso = now.toISOString();
      let endsAt: string | null = null;
      let loggedDuration = "";
      let revokedShareCount = 0;

      if (actionType === "restriction_lifted") {
        if (current) {
          // Remove any remaining links before clearing the restriction row. This
          // also prevents stale links from becoming usable if a previous cleanup
          // attempt failed while the account restriction was active.
          const { data: removed, error: removeError } = await ctx.supabaseAdmin
            .from("file_shares").delete().eq("owner_id", targetId).select("id");
          if (removeError) throw removeError;
          revokedShareCount = (removed || []).length;

          const { error } = await ctx.supabaseAdmin.from("user_moderation_status").delete().eq("user_id", targetId);
          if (error) throw error;
        }
      } else if (actionType !== "warning") {
        const patch: Record<string, unknown> = {
          user_id: targetId, status_reason: reason, updated_at: nowIso, updated_by: user.id,
        };

        if (actionType === "sharing_suspension") {
          if (current?.sharing_banned_at) return json({ error: "This account already has a permanent sharing ban. Lift it before applying a suspension." }, 409);
          const candidate = new Date(now.getTime() + durations[duration] * 3600000);
          const end = laterDate(current?.sharing_suspended_until, candidate);
          endsAt = end.toISOString();
          loggedDuration = duration;
          patch.sharing_suspended_until = endsAt;
        } else if (actionType === "sharing_ban") {
          patch.sharing_banned_at = nowIso;
          patch.sharing_suspended_until = null;
        } else if (actionType === "account_suspension") {
          if (current?.account_banned_at) return json({ error: "This account already has a permanent account ban. Lift it before applying a suspension." }, 409);
          const candidate = new Date(now.getTime() + durations[duration] * 3600000);
          const end = laterDate(current?.account_suspended_until, candidate);
          endsAt = end.toISOString();
          loggedDuration = duration;
          patch.account_suspended_until = endsAt;
        } else if (actionType === "account_ban") {
          patch.account_banned_at = nowIso;
          patch.account_suspended_until = null;
          loggedDuration = "Permanent";
        }

        const { error: statusError } = await ctx.supabaseAdmin.from("user_moderation_status").upsert(patch, { onConflict: "user_id" });
        if (statusError) throw statusError;

        if (["sharing_suspension", "sharing_ban", "account_suspension", "account_ban"].includes(actionType)) {
          const { data: removed, error } = await ctx.supabaseAdmin.from("file_shares")
            .delete().eq("owner_id", targetId).select("id");
          if (error) throw error;
          revokedShareCount = (removed || []).length;
        }
      } else {
        loggedDuration = "Recorded warning";
      }

      const { data: logged, error: logError } = await ctx.supabaseAdmin.from("user_moderation_actions")
        .insert({
          user_id: targetId, action_type: actionType, duration: loggedDuration, ends_at: endsAt,
          reason, related_report_id: reportId, moderator_id: user.id,
        })
        .select("id, user_id, action_type, duration, ends_at, reason, related_report_id, moderator_id, created_at")
        .single();
      if (logError) {
        console.error("Moderation state changed but audit entry failed:", logError.message);
        return json({ error: "The restriction was applied, but its audit entry could not be saved. Contact another moderator before applying another action." }, 500);
      }

      if (reportId) {
        const { error } = await ctx.supabaseAdmin.from("file_reports")
          .update({
            status: "actioned", reviewed_at: nowIso, reviewed_by: user.id,
            moderator_notes: reason,
          }).eq("id", reportId).eq("status", "pending");
        if (error) console.error("Could not update linked report status:", error.message);
      }

      return json({ moderationAction: logged, revokedShareCount });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("Moderation request failed:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Could not process this request." }, 400);
  }
}));
