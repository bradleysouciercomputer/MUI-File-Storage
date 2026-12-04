import { withSupabase } from "npm:@supabase/server";
import { corsHeaders } from "npm:@supabase/supabase-js@2.120.0/cors";

const REPORT_CATEGORIES = new Set([
  "malware",
  "illegal",
  "harassment",
  "privacy",
  "sexual",
  "spam",
  "other",
]);

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function getAccessToken(request: Request) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1] || "";
}

async function getSignedInUser(request: Request, ctx: any) {
  const accessToken = getAccessToken(request);
  if (!accessToken) return { user: null, error: "Sign in is required." };

  const { data, error } = await ctx.supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) {
    return { user: null, error: "Your session is invalid or has expired. Sign in again." };
  }

  return { user: data.user, error: null };
}

async function getModerator(request: Request, ctx: any) {
  const auth = await getSignedInUser(request, ctx);
  if (!auth.user) return { user: null, isModerator: false, error: auth.error };

  const { data, error } = await ctx.supabaseAdmin
    .from("file_moderators")
    .select("user_id")
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (error) {
    console.error("Moderator lookup failed:", error.message);
    return { user: null, isModerator: false, error: "Could not verify moderator access." };
  }

  return { user: auth.user, isModerator: Boolean(data), error: null };
}

Deno.serve(
  withSupabase({ auth: "none" }, async (request: Request, ctx) => {
    if (request.method === "OPTIONS") {
      return new Response("ok", { headers: corsHeaders });
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed." }, 405);
    }

    try {
      const body = await request.json();
      const action = typeof body?.action === "string" ? body.action : "";

      if (action === "submit-report") {
        const token = typeof body?.token === "string" ? body.token : "";
        const category = typeof body?.category === "string" ? body.category : "";
        const details = typeof body?.details === "string" ? body.details.trim() : "";

        if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
          return jsonResponse({ error: "This share link is invalid or has been revoked." }, 404);
        }
        if (!REPORT_CATEGORIES.has(category)) {
          return jsonResponse({ error: "Choose a valid report reason." }, 400);
        }
        if (details.length > 1200) {
          return jsonResponse({ error: "The additional details must be 1,200 characters or fewer." }, 400);
        }

        const { data: share, error: shareError } = await ctx.supabaseAdmin
          .from("file_shares")
          .select("id, owner_id, file_id, created_at")
          .eq("token", token)
          .maybeSingle();

        if (shareError) {
          console.error("Report share lookup failed:", shareError.message);
          return jsonResponse({ error: "Could not submit this report." }, 500);
        }
        if (!share) {
          return jsonResponse({ error: "This share link is invalid or has been revoked." }, 404);
        }

        const { data: file, error: fileError } = await ctx.supabaseAdmin
          .from("user_files")
          .select("id, user_id, name, size, mime_type")
          .eq("id", share.file_id)
          .eq("user_id", share.owner_id)
          .maybeSingle();

        if (fileError) {
          console.error("Report file lookup failed:", fileError.message);
          return jsonResponse({ error: "Could not submit this report." }, 500);
        }
        if (!file) {
          return jsonResponse({ error: "This shared file is no longer available." }, 404);
        }

        const { error: insertError } = await ctx.supabaseAdmin
          .from("file_reports")
          .insert({
            share_id: share.id,
            file_id: file.id,
            owner_id: file.user_id,
            file_name: file.name,
            file_size: Number(file.size) || 0,
            mime_type: file.mime_type || "",
            share_created_at: share.created_at,
            category,
            details,
          });

        if (insertError) {
          if (insertError.code === "23505") {
            return jsonResponse({ error: "This share link has already been reported." }, 409);
          }
          console.error("Report insert failed:", insertError.message);
          return jsonResponse({ error: "Could not submit this report." }, 500);
        }

        return jsonResponse({ submitted: true }, 201);
      }

      if (action === "check-admin") {
        const access = await getModerator(request, ctx);
        if (!access.user) return jsonResponse({ error: access.error }, 401);
        if (access.error) return jsonResponse({ error: access.error }, 500);
        return jsonResponse({ isModerator: access.isModerator });
      }

      if (action === "list-my-blocks") {
        const auth = await getSignedInUser(request, ctx);
        if (!auth.user) return jsonResponse({ error: auth.error }, 401);

        const { data, error } = await ctx.supabaseAdmin
          .from("file_sharing_blocks")
          .select("file_id")
          .eq("owner_id", auth.user.id);

        if (error) {
          console.error("Blocked file lookup failed:", error.message);
          return jsonResponse({ error: "Could not load file sharing restrictions." }, 500);
        }

        return jsonResponse({ blockedFileIds: (data || []).map((row: { file_id: string }) => row.file_id) });
      }

      if (action === "list-reports") {
        const access = await getModerator(request, ctx);
        if (!access.user) return jsonResponse({ error: access.error }, 401);
        if (access.error) return jsonResponse({ error: access.error }, 500);
        if (!access.isModerator) return jsonResponse({ error: "You do not have moderator access." }, 403);

        const { data, error } = await ctx.supabaseAdmin
          .from("file_reports")
          .select("id, file_id, owner_id, file_name, file_size, mime_type, category, details, status, created_at, reviewed_at, reviewed_by, moderator_notes")
          .order("created_at", { ascending: false })
          .limit(200);

        if (error) {
          console.error("Report queue lookup failed:", error.message);
          return jsonResponse({ error: "Could not load reports." }, 500);
        }

        return jsonResponse({ reports: data || [] });
      }

      if (action === "review-report") {
        const access = await getModerator(request, ctx);
        if (!access.user) return jsonResponse({ error: access.error }, 401);
        if (access.error) return jsonResponse({ error: access.error }, 500);
        if (!access.isModerator) return jsonResponse({ error: "You do not have moderator access." }, 403);

        const reportId = typeof body?.reportId === "string" ? body.reportId : "";
        const decision = typeof body?.decision === "string" ? body.decision : "";
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reportId)) {
          return jsonResponse({ error: "Choose a valid report." }, 400);
        }
        if (decision !== "dismiss" && decision !== "block") {
          return jsonResponse({ error: "Choose a valid moderation action." }, 400);
        }

        const { data: report, error: reportError } = await ctx.supabaseAdmin
          .from("file_reports")
          .select("id, file_id, owner_id, file_name, status")
          .eq("id", reportId)
          .maybeSingle();

        if (reportError) {
          console.error("Report lookup failed:", reportError.message);
          return jsonResponse({ error: "Could not review this report." }, 500);
        }
        if (!report) return jsonResponse({ error: "This report no longer exists." }, 404);
        if (report.status !== "pending") {
          return jsonResponse({ error: "This report has already been reviewed." }, 409);
        }

        if (decision === "block") {
          const { error: blockError } = await ctx.supabaseAdmin
            .from("file_sharing_blocks")
            .upsert({
              file_id: report.file_id,
              owner_id: report.owner_id,
              file_name: report.file_name,
              reason: "Blocked after a user report",
              blocked_by: access.user.id,
              blocked_at: new Date().toISOString(),
            }, { onConflict: "file_id" });

          if (blockError) {
            console.error("File sharing block failed:", blockError.message);
            return jsonResponse({ error: "Could not block this file from sharing." }, 500);
          }

          const { error: revokeError } = await ctx.supabaseAdmin
            .from("file_shares")
            .delete()
            .eq("file_id", report.file_id);

          if (revokeError) {
            // The block record already prevents the resolver from issuing new URLs.
            console.error("Existing share cleanup failed:", revokeError.message);
          }
        }

        const nextStatus = decision === "block" ? "actioned" : "dismissed";
        const { data: updated, error: updateError } = await ctx.supabaseAdmin
          .from("file_reports")
          .update({
            status: nextStatus,
            reviewed_at: new Date().toISOString(),
            reviewed_by: access.user.id,
          })
          .eq("id", report.id)
          .eq("status", "pending")
          .select("id, status, reviewed_at")
          .maybeSingle();

        if (updateError || !updated) {
          console.error("Report status update failed:", updateError?.message);
          return jsonResponse({ error: "The moderation action was applied, but the report status could not be updated." }, 500);
        }

        return jsonResponse({ report: updated });
      }

      return jsonResponse({ error: "Unknown action." }, 400);
    } catch (error) {
      console.error("Moderation request failed:", error instanceof Error ? error.message : "Unknown error");
      return jsonResponse({ error: "Could not process this request." }, 400);
    }
  }),
);
