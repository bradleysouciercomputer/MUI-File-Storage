import { withSupabase } from "npm:@supabase/server";
import { corsHeaders } from "npm:@supabase/supabase-js@2.120.0/cors";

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

Deno.serve(withSupabase({ auth: "none" }, async (request: Request, ctx) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const user = await signedInUser(request, ctx);
    if (!user) return json({ error: "Sign in is required. Your session may have expired." }, 401);

    let body: any;
    try {
      body = await request.json();
    } catch {
      return json({ error: "A valid JSON request is required." }, 400);
    }

    const fileId = typeof body?.fileId === "string" ? body.fileId : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(fileId)) {
      return json({ error: "Choose a valid file." }, 400);
    }

    if (body?.reconcileUpload === true) {
      const { data: existing, error: lookupError } = await ctx.supabaseAdmin
        .from("user_files")
        .select("id, user_id")
        .eq("id", fileId)
        .maybeSingle();
      if (lookupError) throw lookupError;

      // A successful insert may have returned a network error to the client.
      // Preserve the object whenever its metadata row already exists.
      if (existing) {
        if (existing.user_id !== user.id) {
          return json({ error: "This file does not belong to your account." }, 404);
        }
        return json({ preserved: true });
      }

      const orphanPath = `${user.id}/${fileId}`;
      const { error: cleanupError } = await ctx.supabaseAdmin.storage
        .from("user-files")
        .remove([orphanPath]);
      const cleanupErrorName = String((cleanupError as any)?.error || "");
      const cleanupStatusCode = String((cleanupError as any)?.statusCode || "");
      const objectAlreadyMissing = Boolean(
        cleanupError
        && (cleanupErrorName === "NotFound" || cleanupStatusCode === "404"),
      );
      if (cleanupError && !objectAlreadyMissing) {
        console.error("Failed upload cleanup failed:", cleanupError.message);
        return json({ error: "The uploaded object could not be cleaned up." }, 502);
      }
      return json({ cleaned: true });
    }

    const { data: file, error: fileError } = await ctx.supabaseAdmin
      .from("user_files")
      .select("id, user_id, storage_path")
      .eq("id", fileId)
      .maybeSingle();
    if (fileError) throw fileError;

    // Repeating a completed delete is safe and reveals no other account data.
    if (!file) return json({ deleted: true, alreadyDeleted: true });
    if (file.user_id !== user.id) return json({ error: "This file does not belong to your account." }, 404);

    const { data: status, error: statusError } = await ctx.supabaseAdmin
      .from("user_moderation_status")
      .select("account_suspended_until, account_banned_at")
      .eq("user_id", user.id)
      .maybeSingle();
    if (statusError) throw statusError;

    const accountRestricted = Boolean(
      status?.account_banned_at
      || (status?.account_suspended_until
        && new Date(status.account_suspended_until).getTime() > Date.now()),
    );
    if (accountRestricted) {
      return json({ error: "Your account is currently restricted from deleting cloud files." }, 403);
    }

    // Always use the Storage API, never SQL, to remove the actual object.
    // An empty response is safe on retries: the object may already be gone
    // while the metadata row remains from an earlier partial failure.
    const { error: storageError } = await ctx.supabaseAdmin.storage
      .from("user-files")
      .remove([file.storage_path]);
    const storageErrorName = String((storageError as any)?.error || "");
    const storageStatusCode = String((storageError as any)?.statusCode || "");
    const objectAlreadyMissing = Boolean(
      storageError
      && (storageErrorName === "NotFound" || storageStatusCode === "404"),
    );
    if (storageError && !objectAlreadyMissing) {
      console.error("Cloud file storage deletion failed:", storageError.message);
      return json({ error: "The file could not be removed from cloud storage. Its record was kept." }, 502);
    }

    const { data: deleted, error: deleteError } = await ctx.supabaseAdmin
      .from("user_files")
      .delete()
      .eq("id", fileId)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    if (deleteError) {
      console.error("Cloud file metadata deletion failed:", deleteError.message);
      return json({
        error: "The file data was removed, but its database record could not be cleaned up. Retry the deletion; it is safe to retry.",
      }, 500);
    }

    if (!deleted) {
      const { data: remaining, error: verifyError } = await ctx.supabaseAdmin
        .from("user_files")
        .select("id")
        .eq("id", fileId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (verifyError) throw verifyError;
      if (remaining) {
        return json({
          error: "The file data was removed, but its database record could not be cleaned up. Retry the deletion; it is safe to retry.",
        }, 500);
      }
    }

    return json({ deleted: true });
  } catch (error) {
    console.error("Cloud file deletion failed:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Could not delete this cloud file." }, 500);
  }
}));
