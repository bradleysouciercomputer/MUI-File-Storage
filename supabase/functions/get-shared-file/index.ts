import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { corsHeaders } from "npm:@supabase/supabase-js@2.120.0/cors";

const PROJECT_URL = Deno.env.get("SUPABASE_URL");
const secretKeysValue = Deno.env.get("SUPABASE_SECRET_KEYS");
const secretKey = secretKeysValue
  ? JSON.parse(secretKeysValue).default
  : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

if (!PROJECT_URL || !secretKey) {
  throw new Error("Supabase server credentials are not configured.");
}

const supabaseAdmin = createClient(PROJECT_URL, secretKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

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

Deno.serve(async (request: Request) => {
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

    const { data: share, error: shareError } = await supabaseAdmin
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

    const { data: file, error: fileError } = await supabaseAdmin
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

    const { data: signed, error: signedError } = await supabaseAdmin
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
});
