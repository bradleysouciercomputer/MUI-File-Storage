import { withSupabase } from "npm:@supabase/server";
import { corsHeaders } from "npm:@supabase/supabase-js@2.120.0/cors";

const categories = new Set(["malware", "illegal", "harassment", "privacy", "sexual", "spam", "other"]);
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
        .from("file_sharing_blocks").select("file_id").eq("owner_id", user.id);
      if (error) throw error;
      return json({ blockedFileIds: (data || []).map((row: { file_id: string }) => row.file_id) });
    }

    if (action === "list-reports" || action === "review-report") {
      if (!(await moderator(user, ctx))) return json({ error: "You do not have moderator access." }, 403);
    }

    if (action === "list-reports") {
      const { data, error } = await ctx.supabaseAdmin.from("file_reports")
        .select("id, file_id, owner_id, file_name, file_size, mime_type, category, details, status, created_at, reviewed_at, reviewed_by, moderator_notes")
        .order("created_at", { ascending: false }).limit(200);
      if (error) throw error;
      return json({ reports: data || [] });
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
        if (revokeError) console.error("Could not clean up existing share rows:", revokeError.message);
      }

      const { data: updated, error } = await ctx.supabaseAdmin.from("file_reports")
        .update({ status: decision === "block" ? "actioned" : "dismissed", reviewed_at: new Date().toISOString(), reviewed_by: user.id })
        .eq("id", id).eq("status", "pending").select("id, status, reviewed_at").maybeSingle();
      if (error || !updated) {
        console.error("Report status update failed:", error?.message);
        return json({ error: "The moderation action was applied, but the report status could not be updated." }, 500);
      }
      return json({ report: updated });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("Moderation request failed:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Could not process this request." }, 400);
  }
}));
