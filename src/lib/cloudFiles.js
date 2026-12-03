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
    await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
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
  const { error: storageError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .remove([file.storagePath]);

  if (storageError) throw storageError;

  const { error } = await supabase
    .from('user_files')
    .delete()
    .eq('id', file.id);

  if (error) throw error;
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
  return btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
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

export async function getSharedCloudFile(token) {
  const { data, error } = await supabase.functions.invoke('get-shared-file', {
    body: { token },
  });

  if (error) {
    throw new Error('This share link is invalid, revoked, or temporarily unavailable.');
  }
  if (!data?.file?.name || !data?.signedUrl) {
    throw new Error('This share link is invalid, revoked, or temporarily unavailable.');
  }

  return data;
}
