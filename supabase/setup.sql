-- Supabase setup for MUI File Storage.
-- The production project has already been provisioned with this schema.
-- get-shared-file and moderate-shares use server-only service_role access.

create table if not exists public.user_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 255),
  storage_path text not null unique,
  size bigint not null check (size >= 0),
  mime_type text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_files_storage_path_owner_check
    check (storage_path = user_id::text || '/' || id::text)
);

create index if not exists user_files_user_created_idx
  on public.user_files (user_id, created_at desc);

alter table public.user_files enable row level security;

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.user_files to authenticated;

drop policy if exists "Users can view their own files" on public.user_files;
create policy "Users can view their own files"
  on public.user_files for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own files" on public.user_files;
create policy "Users can add their own files"
  on public.user_files for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can rename their own files" on public.user_files;
create policy "Users can rename their own files"
  on public.user_files for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own files" on public.user_files;
create policy "Users can delete their own files"
  on public.user_files for delete to authenticated
  using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit)
values ('user-files', 'user-files', false, 52428800)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit;

drop policy if exists "User files select own" on storage.objects;
create policy "User files select own"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "User files insert own" on storage.objects;
create policy "User files insert own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "User files update own" on storage.objects;
create policy "User files update own"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "User files delete own" on storage.objects;
create policy "User files delete own"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Share links are unguessable bearer links. Only the owning user can list,
-- create, or revoke their shares. Anonymous users cannot query this table.
create table if not exists public.file_shares (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  file_id uuid not null references public.user_files (id) on delete cascade,
  token text not null unique check (char_length(token) = 43),
  created_at timestamptz not null default now()
);

create index if not exists file_shares_file_created_idx
  on public.file_shares (file_id, created_at desc);
create index if not exists file_shares_owner_idx
  on public.file_shares (owner_id);

alter table public.file_shares enable row level security;

revoke all privileges on table public.user_files, public.file_shares from anon;
revoke truncate, references, trigger
  on table public.user_files, public.file_shares
  from authenticated;

grant select, insert, update, delete on table public.user_files to authenticated;
grant select, insert, delete on table public.file_shares to authenticated;

drop policy if exists "Users can view their own file shares" on public.file_shares;
create policy "Users can view their own file shares"
  on public.file_shares for select to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists "Users can create shares for their own files" on public.file_shares;
create policy "Users can create shares for their own files"
  on public.file_shares for insert to authenticated
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.user_files
      where user_files.id = file_shares.file_id
        and user_files.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users can revoke their own file shares" on public.file_shares;
create policy "Users can revoke their own file shares"
  on public.file_shares for delete to authenticated
  using ((select auth.uid()) = owner_id);

-- The Edge Function uses the server-side service_role client to resolve
-- an unguessable share token and mint a signed URL. It needs read-only
-- access to these two metadata tables; anon receives no table privileges.
grant select on table public.user_files, public.file_shares to service_role;


-- Reporting and moderation. These records are accessed only by the
-- server-side moderate-shares Edge Function, never directly by browser users.
create table if not exists public.file_moderators (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.file_reports (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null unique,
  file_id uuid not null,
  owner_id uuid not null,
  file_name text not null,
  file_size bigint not null default 0 check (file_size >= 0),
  mime_type text not null default '',
  share_created_at timestamptz,
  category text not null check (category in (
    'malware', 'illegal', 'harassment', 'privacy', 'sexual', 'spam', 'other'
  )),
  details text not null default '' check (char_length(details) <= 1200),
  status text not null default 'pending'
    check (status in ('pending', 'dismissed', 'actioned')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  moderator_notes text not null default ''
);

create index if not exists file_reports_status_created_idx
  on public.file_reports (status, created_at desc);
create index if not exists file_reports_file_idx
  on public.file_reports (file_id);

-- Report history is retained when an individual share link is revoked,
-- but all reports are deleted with their parent file. share_id intentionally
-- has no foreign key to file_shares so link revocation does not erase evidence.
create table if not exists public.file_sharing_blocks (
  file_id uuid primary key,
  owner_id uuid not null,
  file_name text not null,
  reason text not null,
  blocked_at timestamptz not null default now(),
  blocked_by uuid not null
);

create index if not exists file_sharing_blocks_owner_idx
  on public.file_sharing_blocks (owner_id, blocked_at desc);

-- Add cascades to file-owned moderation metadata. These checks also make this
-- setup script safe to run against a project created with the earlier schema.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.file_reports'::regclass
      and conname = 'file_reports_file_id_fkey'
  ) then
    alter table public.file_reports
      add constraint file_reports_file_id_fkey
      foreign key (file_id) references public.user_files (id) on delete cascade;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.file_sharing_blocks'::regclass
      and conname = 'file_sharing_blocks_file_id_fkey'
  ) then
    alter table public.file_sharing_blocks
      add constraint file_sharing_blocks_file_id_fkey
      foreign key (file_id) references public.user_files (id) on delete cascade;
  end if;
end
$$;

comment on constraint file_reports_file_id_fkey on public.file_reports
  is 'Delete a report with its parent file; reports survive individual share-link revocation.';

comment on constraint file_sharing_blocks_file_id_fkey on public.file_sharing_blocks
  is 'Remove a file sharing block when its parent file is deleted.';

alter table public.file_moderators enable row level security;
alter table public.file_reports enable row level security;
alter table public.file_sharing_blocks enable row level security;

revoke all privileges on table public.file_moderators, public.file_reports,
  public.file_sharing_blocks from public, anon, authenticated;
grant select on table public.file_moderators to service_role;
grant select, insert, update, delete on table public.file_reports,
  public.file_sharing_blocks to service_role;
grant delete on table public.file_shares to service_role;

-- Account-level repeat-offender moderation.
-- The current-state table is readable only by its owner; only the server-side
-- Edge Function can change it or read the audit history. No SECURITY DEFINER
-- helper is needed: write policies check the caller's own RLS-protected row.

create table if not exists public.user_moderation_status (
  user_id uuid primary key references auth.users (id) on delete cascade,
  sharing_suspended_until timestamptz,
  sharing_banned_at timestamptz,
  account_suspended_until timestamptz,
  account_banned_at timestamptz,
  status_reason text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

create index if not exists user_moderation_status_updated_by_idx
  on public.user_moderation_status (updated_by);

create table if not exists public.user_moderation_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  action_type text not null check (action_type in (
    'warning', 'sharing_suspension', 'sharing_ban',
    'account_suspension', 'account_ban', 'restriction_lifted'
  )),
  duration text not null default '',
  ends_at timestamptz,
  reason text not null check (char_length(btrim(reason)) between 1 and 1200),
  related_report_id uuid references public.file_reports (id) on delete set null,
  moderator_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists user_moderation_actions_user_created_idx
  on public.user_moderation_actions (user_id, created_at desc);
create index if not exists user_moderation_actions_report_idx
  on public.user_moderation_actions (related_report_id);
create index if not exists user_moderation_actions_moderator_idx
  on public.user_moderation_actions (moderator_id);

alter table public.user_moderation_status enable row level security;
alter table public.user_moderation_actions enable row level security;

revoke all privileges on table public.user_moderation_status,
  public.user_moderation_actions from public, anon, authenticated;
grant select on table public.user_moderation_status to authenticated;
grant all privileges on table public.user_moderation_status,
  public.user_moderation_actions to service_role;

drop policy if exists "Users can view their own moderation status" on public.user_moderation_status;
create policy "Users can view their own moderation status"
  on public.user_moderation_status for select to authenticated
  using ((select auth.uid()) = user_id);

-- A full account suspension blocks cloud file access for active sessions too.
-- Expired temporary restrictions stop applying automatically.
drop policy if exists "Users can view their own files" on public.user_files;
create policy "Users can view their own files"
  on public.user_files for select to authenticated
  using (
    (select auth.uid()) = user_id
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  );

drop policy if exists "Users can add their own files" on public.user_files;
create policy "Users can add their own files"
  on public.user_files for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  );

drop policy if exists "Users can rename their own files" on public.user_files;
create policy "Users can rename their own files"
  on public.user_files for update to authenticated
  using (
    (select auth.uid()) = user_id
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  )
  with check (
    (select auth.uid()) = user_id
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  );

drop policy if exists "Users can delete their own files" on public.user_files;
create policy "Users can delete their own files"
  on public.user_files for delete to authenticated
  using (
    (select auth.uid()) = user_id
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  );

drop policy if exists "Users can view their own file shares" on public.file_shares;
create policy "Users can view their own file shares"
  on public.file_shares for select to authenticated
  using (
    (select auth.uid()) = owner_id
    and not exists (
      select 1 from public.user_moderation_status status
      where status.user_id = (select auth.uid())
        and (
          status.account_banned_at is not null
          or status.account_suspended_until > now()
          or status.sharing_banned_at is not null
          or status.sharing_suspended_until > now()
        )
    )
    and not exists (
      select 1 from public.file_sharing_blocks blocked
      where blocked.file_id = file_shares.file_id
        and blocked.owner_id = (select auth.uid())
    )
  );

drop policy if exists "Users can create shares for their own files" on public.file_shares;
create policy "Users can create shares for their own files"
  on public.file_shares for insert to authenticated
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.user_files
      where user_files.id = file_shares.file_id
        and user_files.user_id = (select auth.uid())
    )
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (
          s.account_banned_at is not null
          or s.account_suspended_until > now()
          or s.sharing_banned_at is not null
          or s.sharing_suspended_until > now()
        )
    )
  );

-- Keep the existing "Users can revoke their own file shares" policy so users
-- can revoke individual links. All links are revoked by the moderator when a
-- sharing restriction is applied.

drop policy if exists "User files select own" on storage.objects;
create policy "User files select own"
  on storage.objects for select to authenticated
  using (
    storage.allow_any_operation(array[
      'storage.object.get_authenticated',
      'object.get_authenticated_info',
      'storage.object.delete_many',
      'storage.object.delete'
    ])
    and bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  );

comment on policy "User files select own" on storage.objects
  is 'Allows owners to download, read required object info, and resolve delete operations; still blocks listing and signed URL creation. Full account suspensions block access.';

drop policy if exists "User files insert own" on storage.objects;
create policy "User files insert own"
  on storage.objects for insert to authenticated
  with check (
    storage.allow_only_operation('storage.object.upload')
    and bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  );

comment on policy "User files insert own" on storage.objects
  is 'Allows authenticated direct uploads to the owner folder, but not signed upload URL creation; full account suspensions block uploads.';

drop policy if exists "User files update own" on storage.objects;
create policy "User files update own"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  )
  with check (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  );

drop policy if exists "User files delete own" on storage.objects;
create policy "User files delete own"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (
      select 1 from public.user_moderation_status s
      where s.user_id = (select auth.uid())
        and (s.account_banned_at is not null or s.account_suspended_until > now())
    )
  );

-- Enforce per-file moderation blocks at link creation time. The owner may
-- read only their own block rows; they cannot add, edit, or remove blocks.
grant select on table public.file_sharing_blocks to authenticated;

drop policy if exists "Users can view their own sharing blocks" on public.file_sharing_blocks;
create policy "Users can view their own sharing blocks"
  on public.file_sharing_blocks for select to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists "Users can create shares for their own files" on public.file_shares;
create policy "Users can create shares for their own files"
  on public.file_shares for insert to authenticated
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1
      from public.user_files
      where user_files.id = file_shares.file_id
        and user_files.user_id = (select auth.uid())
    )
    and not exists (
      select 1
      from public.file_sharing_blocks blocked
      where blocked.file_id = file_shares.file_id
        and blocked.owner_id = (select auth.uid())
    )
    and not exists (
      select 1
      from public.user_moderation_status status
      where status.user_id = (select auth.uid())
        and (
          status.account_banned_at is not null
          or status.account_suspended_until > now()
          or status.sharing_banned_at is not null
          or status.sharing_suspended_until > now()
        )
    )
  );

comment on policy "Users can create shares for their own files" on public.file_shares
  is 'Only file owners can create links, and blocked files or restricted accounts cannot create new links even through direct API calls.';

 
-- Private moderator audit trail. User-facing moderation history can be cleared,
-- while a separate restricted log records that an administrative action occurred.
create table if not exists public.moderation_audit_log (
  id uuid primary key default gen_random_uuid(),
  moderator_id uuid references auth.users(id) on delete set null,
  target_user_id uuid references auth.users(id) on delete set null,
  target_file_id uuid,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists moderation_audit_log_target_user_created_idx
  on public.moderation_audit_log (target_user_id, created_at desc);

create index if not exists moderation_audit_log_moderator_created_idx
  on public.moderation_audit_log (moderator_id, created_at desc);

alter table public.moderation_audit_log enable row level security;
revoke all privileges on table public.moderation_audit_log from public, anon, authenticated;
grant all privileges on table public.moderation_audit_log to service_role;
comment on table public.moderation_audit_log is
  'Private moderator audit trail for administrative actions that are not represented by user-facing moderation sanctions.';

-- Keep immutable file metadata server-controlled. All cloud deletes go
-- through delete-cloud-file so Storage and Postgres metadata are cleaned up
-- together and a retry can safely finish an interrupted cleanup.
revoke update, delete on table public.user_files from authenticated;
grant update (name, updated_at) on table public.user_files to authenticated;
grant delete on table public.user_files to service_role;
