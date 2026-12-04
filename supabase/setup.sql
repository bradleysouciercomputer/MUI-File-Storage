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
do $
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
$;

comment on constraint file_reports_file_id_fkey on public.file_reports
  is 'Delete a report with its parent file; reports survive individual share-link revocation.';

comment on constraint file_sharing_blocks_file_id_fkey on public.file_sharing_blocks
  is 'Remove a file sharing block when its parent file is deleted.'

alter table public.file_moderators enable row level security;
alter table public.file_reports enable row level security;
alter table public.file_sharing_blocks enable row level security;

revoke all privileges on table public.file_moderators, public.file_reports,
  public.file_sharing_blocks from public, anon, authenticated;
grant select on table public.file_moderators to service_role;
grant select, insert, update, delete on table public.file_reports,
  public.file_sharing_blocks to service_role;
grant delete on table public.file_shares to service_role;
