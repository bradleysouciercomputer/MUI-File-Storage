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

async function resolveSharedFile(token: string, ctx: any) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return { error: "This share link is invalid or has been revoked.", status: 404 };
  }

  const { data: share, error: shareError } = await ctx.supabaseAdmin
    .from("file_shares")
    .select("id, owner_id, file_id")
    .eq("token", token)
    .maybeSingle();

  if (shareError) {
    console.error("Share lookup failed:", shareError.message);
    return { error: "Could not open this share link.", status: 500 };
  }
  if (!share) return { error: "This share link is invalid or has been revoked.", status: 404 };

  const { data: blockedFile, error: blockError } = await ctx.supabaseAdmin
    .from("file_sharing_blocks")
    .select("file_id")
    .eq("file_id", share.file_id)
    .maybeSingle();

  if (blockError) {
    console.error("File sharing restriction lookup failed:", blockError.message);
    return { error: "Could not verify access to this shared file.", status: 500 };
  }
  if (blockedFile) {
    return { error: "This file has been blocked from sharing by a moderator.", status: 410 };
  }

  const { data: accountStatus, error: statusError } = await ctx.supabaseAdmin
    .from("user_moderation_status")
    .select("sharing_suspended_until, sharing_banned_at, account_suspended_until, account_banned_at")
    .eq("user_id", share.owner_id)
    .maybeSingle();

  if (statusError) {
    console.error("Account restriction lookup failed:", statusError.message);
    return { error: "Could not verify access to this shared file.", status: 500 };
  }

  const now = Date.now();
  if (
    accountStatus?.account_banned_at
    || (accountStatus?.account_suspended_until && new Date(accountStatus.account_suspended_until).getTime() > now)
  ) {
    return { error: "This account is currently suspended.", status: 410 };
  }

  if (
    accountStatus?.sharing_banned_at
    || (accountStatus?.sharing_suspended_until && new Date(accountStatus.sharing_suspended_until).getTime() > now)
  ) {
    return { error: "This account is currently restricted from sharing files.", status: 410 };
  }

  const { data: file, error: fileError } = await ctx.supabaseAdmin
    .from("user_files")
    .select("id, user_id, name, size, mime_type, storage_path")
    .eq("id", share.file_id)
    .eq("user_id", share.owner_id)
    .maybeSingle();

  if (fileError) {
    console.error("Shared file lookup failed:", fileError.message);
    return { error: "Could not open this shared file.", status: 500 };
  }
  if (!file) return { error: "This share link is invalid or has been revoked.", status: 404 };

  return { file };
}

Deno.serve(
  withSupabase({ auth: "none" }, async (request: Request, ctx) => {
    if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (request.method !== "POST" && request.method !== "GET") {
      return jsonResponse({ error: "Method not allowed." }, 405);
    }

    try {
      let token = "";
      if (request.method === "GET") {
        token = new URL(request.url).searchParams.get("token") || "";
      } else {
        const body = await request.json();
        token = typeof body?.token === "string" ? body.token : "";
      }

      const resolved = await resolveSharedFile(token, ctx);
      if ("error" in resolved) return jsonResponse({ error: resolved.error }, resolved.status);

      const file = resolved.file;
      if (request.method === "POST") {
        const downloadUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/get-shared-file?token=${encodeURIComponent(token)}`;
        return jsonResponse({
          file: {
            name: file.name,
            size: Number(file.size) || 0,
            mimeType: file.mime_type || "",
          },
          downloadUrl,
        });
      }

      // Do not mint a long-lived Storage signed URL here. Proxy the download so
      // every click re-checks the file block and account status before bytes leave
      // the private bucket. This makes newly requested downloads revocable at once.
      const { data: blob, error: downloadError } = await ctx.supabaseAdmin
        .storage.from("user-files").download(file.storage_path);

      if (downloadError || !blob) {
        console.error("Shared file download failed:", downloadError?.message);
        return jsonResponse({ error: "Could not download this file right now." }, 500);
      }

      const safeAsciiName = String(file.name || "download")
        .replace(/[^\x20-\x7E]/g, "_")
        .replace(/["\\\r\n]/g, "_");
      const encodedName = encodeURIComponent(String(file.name || "download"));
      return new Response(blob.stream(), {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": file.mime_type || "application/octet-stream",
          "Content-Disposition": `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`,
          "Content-Length": String(blob.size),
          "Cache-Control": "no-store, private",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      console.error("Shared file request failed:", error instanceof Error ? error.message : "Unknown error");
      return jsonResponse({ error: "Could not open this share link." }, 400);
    }
  }),
);
