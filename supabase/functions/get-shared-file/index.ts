import { withSupabase } from "npm:@supabase/server";
import { corsHeaders } from "npm:@supabase/supabase-js@2.120.0/cors";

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
      const token = typeof body?.token === "string" ? body.token : "";

      // 32 bytes encoded as unpadded base64url is 43 characters.
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
        return jsonResponse({ error: "This share link is invalid or has been revoked." }, 404);
      }

      const { data: share, error: shareError } = await ctx.supabaseAdmin
        .from("file_shares")
        .select("id, owner_id, file_id")
        .eq("token", token)
        .maybeSingle();

      if (shareError) {
        console.error("Share lookup failed:", shareError.message);
        return jsonResponse({ error: "Could not open this share link." }, 500);
      }

      if (!share) {
        return jsonResponse({ error: "This share link is invalid or has been revoked." }, 404);
      }

      const { data: blockedFile, error: blockError } = await ctx.supabaseAdmin
        .from("file_sharing_blocks")
        .select("file_id")
        .eq("file_id", share.file_id)
        .maybeSingle();

      if (blockError) {
        console.error("File sharing restriction lookup failed:", blockError.message);
        return jsonResponse({ error: "Could not verify access to this shared file." }, 500);
      }

      if (blockedFile) {
        return jsonResponse({ error: "This file has been blocked from sharing by a moderator." }, 410);
      }

      const { data: accountStatus, error: statusError } = await ctx.supabaseAdmin
        .from("user_moderation_status")
        .select("sharing_suspended_until, sharing_banned_at, account_suspended_until, account_banned_at")
        .eq("user_id", share.owner_id)
        .maybeSingle();

      if (statusError) {
        console.error("Account restriction lookup failed:", statusError.message);
        return jsonResponse({ error: "Could not verify access to this shared file." }, 500);
      }

      const now = Date.now();
      if (
        accountStatus?.account_banned_at
        || (accountStatus?.account_suspended_until && new Date(accountStatus.account_suspended_until).getTime() > now)
      ) {
        return jsonResponse({ error: "This account is currently suspended." }, 410);
      }

      if (
        accountStatus?.sharing_banned_at
        || (accountStatus?.sharing_suspended_until && new Date(accountStatus.sharing_suspended_until).getTime() > now)
      ) {
        return jsonResponse({ error: "This account is currently restricted from sharing files." }, 410);
      }

      const { data: file, error: fileError } = await ctx.supabaseAdmin
        .from("user_files")
        .select("id, user_id, name, size, mime_type, storage_path")
        .eq("id", share.file_id)
        .eq("user_id", share.owner_id)
        .maybeSingle();

      if (fileError) {
        console.error("Shared file lookup failed:", fileError.message);
        return jsonResponse({ error: "Could not open this shared file." }, 500);
      }

      if (!file) {
        return jsonResponse({ error: "This share link is invalid or has been revoked." }, 404);
      }

      const { data: signed, error: signedError } = await ctx.supabaseAdmin
        .storage
        .from("user-files")
        .createSignedUrl(file.storage_path, 3600, { download: file.name });

      if (signedError || !signed?.signedUrl) {
        console.error("Shared file URL creation failed:", signedError?.message);
        return jsonResponse({ error: "Could not prepare this file for download." }, 500);
      }

      return jsonResponse({
        file: {
          name: file.name,
          size: Number(file.size) || 0,
          mimeType: file.mime_type || "",
        },
        signedUrl: signed.signedUrl,
        expiresIn: 3600,
      });
    } catch (error) {
      console.error("Shared file request failed:", error instanceof Error ? error.message : "Unknown error");
      return jsonResponse({ error: "Could not open this share link." }, 400);
    }
  }),
);
