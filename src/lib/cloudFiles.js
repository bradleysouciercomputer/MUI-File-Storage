import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://fvyyciupxgphgmquvaah.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_iQhrOarnHJyUd5mQLUclDQ_cTBvYCGX';
export const STORAGE_BUCKET = 'user-files';
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
  },
});

export function normalizeCloudFile(record) {
  return {
    id: record.id,
    name: record.name,
    size: Number(record.size) || 0,
    type: record.mime_type || '',
    addedAt: new Date(record.created_at).getTime(),
    storagePath: record.storage_path,
    isCloud: true,
  };
}

export async function listCloudFiles() {
  const { data, error } = await supabase
    .from('user_files')
    .select('id, name, size, mime_type, storage_path, created_at')
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data || []).map(normalizeCloudFile);
}

export async function uploadCloudFile(file, userId) {
  const blob = file.blob || file;
  const name = file.name || 'Untitled file';
  const size = Number(file.size ?? blob.size ?? 0);
  const mimeType = file.type || blob.type || '';

  if (size > MAX_UPLOAD_BYTES) {
    throw new Error('Files must be 50 MB or smaller.');
  }

  const id = crypto.randomUUID();
  const storagePath = `${userId}/${id}`;
  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, blob, {
      contentType: mimeType || 'application/octet-stream',
      upsert: false,
    });

  if (uploadError) throw uploadError;

  const { data, error } = await supabase
    .from('user_files')
    .insert({
      id,
      user_id: userId,
      name,
      storage_path: storagePath,
      size,
      mime_type: mimeType,
    })
    .select('id, name, size, mime_type, storage_path, created_at')
    .single();

  if (error) {
    // The insert response can fail after Postgres has already committed.
    // Check for the row first so we never delete the object for a file that
    // actually saved successfully.
    const { data: savedFile, error: lookupError } = await supabase
      .from('user_files')
      .select('id, name, size, mime_type, storage_path, created_at')
      .eq('id', id)
      .maybeSingle();

    if (!lookupError && savedFile) return normalizeCloudFile(savedFile);

    // If no row was created, the server can clean up the just-uploaded object
    // using the authenticated user's own folder. This also works when a
    // temporary account restriction prevents client-side Storage deletion.
    const { data: cleanup, error: cleanupError } = await supabase.functions.invoke('delete-cloud-file', {
      body: { fileId: id, reconcileUpload: true },
    });

    if (!cleanupError && cleanup?.preserved) {
      const { data: confirmedFile, error: confirmError } = await supabase
        .from('user_files')
        .select('id, name, size, mime_type, storage_path, created_at')
        .eq('id', id)
        .maybeSingle();

      if (!confirmError && confirmedFile) return normalizeCloudFile(confirmedFile);
      throw new Error('This upload may have succeeded, but the app could not confirm it. Refresh your cloud files before trying again.');
    }

    if (cleanupError || cleanup?.error || !cleanup?.cleaned) {
      console.error('Cloud upload cleanup could not be confirmed:', cleanupError || cleanup);
      throw new Error('The upload response failed and cleanup could not be confirmed. Refresh your cloud files before retrying to avoid creating a duplicate.');
    }

    throw error;
  }

  return normalizeCloudFile(data);
}

export async function renameCloudFile(file, name) {
  const { data, error } = await supabase
    .from('user_files')
    .update({ name, updated_at: new Date().toISOString() })
    .eq('id', file.id)
    .select('id, name, size, mime_type, storage_path, created_at')
    .single();

  if (error) throw error;
  return normalizeCloudFile(data);
}

export async function deleteCloudFile(file) {
  const { data, error } = await supabase.functions.invoke('delete-cloud-file', {
    body: { fileId: file.id },
  });

  if (error) {
    let message = error.message || 'Could not delete this cloud file.';
    try {
      const response = await error.context?.json?.();
      if (response?.error) message = response.error;
    } catch {
      // Keep the SDK error when the response body cannot be read.
    }
    throw new Error(message);
  }

  if (data?.error) throw new Error(data.error);
  if (!data?.deleted) {
    throw new Error('The server did not confirm that this file was deleted.');
  }
}

export async function downloadCloudFile(file) {
  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .download(file.storagePath);

  if (error) throw error;
  return data;
}

function createShareToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export async function listCloudFileShares(fileId) {
  const { data, error } = await supabase
    .from('file_shares')
    .select('id, token, created_at')
    .eq('file_id', fileId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data || []).map((share) => ({
    id: share.id,
    token: share.token,
    createdAt: new Date(share.created_at).getTime(),
  }));
}

export async function createCloudFileShare(fileId, ownerId) {
  const token = createShareToken();
  const { data, error } = await supabase
    .from('file_shares')
    .insert({
      owner_id: ownerId,
      file_id: fileId,
      token,
    })
    .select('id, token, created_at')
    .single();

  if (error) throw error;
  return {
    id: data.id,
    token: data.token,
    createdAt: new Date(data.created_at).getTime(),
  };
}

export async function revokeCloudFileShare(shareId) {
  const { error } = await supabase
    .from('file_shares')
    .delete()
    .eq('id', shareId);

  if (error) throw error;
}

async function invokeModeration(body) {
  const { data, error } = await supabase.functions.invoke('moderate-shares', { body });
  if (error) {
    let message = error.message || 'The moderation service is unavailable.';
    try {
      const response = await error.context?.json?.();
      if (response?.error) message = response.error;
    } catch {
      // Use the SDK error when the response body cannot be read.
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function submitCloudFileReport(token, category, details) {
  return invokeModeration({ action: 'submit-report', token, category, details });
}

export async function checkModerationAccess() {
  const result = await invokeModeration({ action: 'check-admin' });
  return Boolean(result.isModerator);
}

export async function listBlockedCloudFileIds() {
  const result = await invokeModeration({ action: 'list-my-blocks' });
  return Array.isArray(result.blockedFileIds) ? result.blockedFileIds : [];
}

export async function getMyModerationInfo() {
  const result = await invokeModeration({ action: 'my-moderation-info' });
  return {
    status: result.status || null,
    actions: Array.isArray(result.actions) ? result.actions : [],
    confirmedViolations: Number(result.confirmedViolations) || 0,
    blockedFiles: Array.isArray(result.blockedFiles) ? result.blockedFiles : [],
  };
}

export async function listModerationReports() {
  const result = await invokeModeration({ action: 'list-reports' });
  return Array.isArray(result.reports) ? result.reports : [];
}

export async function listModerationBlockedFiles() {
  const result = await invokeModeration({ action: 'list-blocked-files' });
  return Array.isArray(result.blockedFiles) ? result.blockedFiles : [];
}

export async function searchModerationUsers(query) {
  const result = await invokeModeration({ action: 'search-users', query });
  return Array.isArray(result.users) ? result.users : [];
}

export async function unblockModerationFile(fileId) {
  return invokeModeration({ action: 'unblock-file', fileId });
}

export async function clearModerationHistory(userId) {
  return invokeModeration({ action: 'clear-user-history', userId });
}

export async function downloadModerationCloudFile(fileId) {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.access_token) throw new Error('Sign in again to review reported files.');

  const response = await fetch(`${SUPABASE_URL}/functions/v1/moderation-file`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ fileId }),
  });

  if (!response.ok) {
    let message = 'This reported file could not be retrieved.';
    try {
      const result = await response.json();
      if (result?.error) message = result.error;
    } catch {
      // Keep the user-facing fallback when the response isn't JSON.
    }
    throw new Error(message);
  }

  return response.blob();
}

export async function reviewModerationReport(reportId, decision) {
  return invokeModeration({ action: 'review-report', reportId, decision });
}

export async function applyModerationAccountAction({
  userId,
  actionType,
  duration,
  reason,
  reportId,
}) {
  return invokeModeration({
    action: 'moderate-account',
    userId,
    actionType,
    duration,
    reason,
    reportId,
  });
}

export async function getSharedCloudFile(token) {
  const { data, error } = await supabase.functions.invoke('get-shared-file', {
    body: { token },
  });

  if (error) {
    let message = 'This share link is invalid, revoked, or temporarily unavailable.';
    try {
      const response = await error.context?.json?.();
      if (response?.error) message = response.error;
    } catch {
      // Use the generic invalid-link message if the response isn't JSON.
    }
    throw new Error(message);
  }
  if (!data?.file?.name) {
    throw new Error(data?.error || 'This share link is invalid, revoked, or temporarily unavailable.');
  }

  return { file: data.file, token };
}

export async function downloadSharedCloudFile(token) {
  const response = await fetch(`${SUPABASE_URL}/functions/v1/get-shared-file`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
    },
    body: JSON.stringify({ token, download: true }),
  });

  if (!response.ok) {
    let message = 'This shared file is no longer available.';
    try {
      const result = await response.json();
      if (result?.error) message = result.error;
    } catch {
      // Keep the user-facing fallback when the function doesn't return JSON.
    }
    throw new Error(message);
  }

  return response.blob();
}
