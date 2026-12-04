# MUI File Storage

A simple file storage app built with the official [MUI Material UI](https://mui.com/material-ui/) component library.

## Features

- Add one or multiple files
- View file names, types, sizes, and dates added
- Preview text, images, PDFs, audio, and video
- Download, rename, and delete files
- Keep files in separate local browser profiles
- Switch between local and Supabase cloud storage
- Create a cloud account with email and password
- Access cloud files on other devices after signing in
- Import files from the currently selected local profile into cloud storage
- Create share links for cloud files and revoke them at any time
- Let recipients download shared files without creating an account
- Report inappropriate shared files without signing in
- Give moderators a private report queue and tools to block sharing of reported files
- Track confirmed account violations, moderation history, warnings, and escalating sharing/account restrictions
- Light and dark themes

## Local storage

Local files are stored in IndexedDB in the browser on the device where they are added. They are not uploaded automatically. Files do not appear in another browser or on another device. Clearing this site's browser data can remove locally stored files.

The **Import local files** action in Cloud mode copies files from the currently selected local profile to your cloud account. It does not delete the originals.

## Cloud storage

Cloud accounts use Supabase Auth, Supabase Storage, and the `public.user_files` metadata table. The `user-files` bucket is private. Row Level Security policies limit each account to its own metadata rows and objects.

The current bucket limit is **50 MB per file**. Cloud uploads larger than this are rejected by the app.

### Sharing

Use the Share action on a cloud file to create a private share link. Anyone with the link can download that one file without signing in. Links do not expire automatically, but the owner can revoke them from the Share dialog.

Shared files are resolved by the `get-shared-file` Edge Function. The function validates the link against the private `file_shares` table and checks file-level and account-level moderation restrictions. Downloads are proxied through the function rather than exposing a long-lived Storage signed URL, so each download request is checked again before the private object is returned. A signed URL issued by an older version may remain usable until its original one-hour expiry. Local-only files must be imported into Cloud before they can be shared.

### Authentication redirect setup

In Supabase Dashboard, open **Authentication → URL Configuration** and set:

- **Site URL:** `https://bradleysouciercomputer.github.io/MUI-File-Storage/`
- **Redirect URLs:** add `https://bradleysouciercomputer.github.io/MUI-File-Storage/**`

This lets email-confirmation links return to the GitHub Pages app. For local development, also add `http://localhost:5173/**` to Redirect URLs.

### Supabase schema

The production Supabase project is already provisioned. The metadata schema, sharing table, grants, and private Storage policies are documented in `supabase/setup.sql`. The deployed Edge Function sources are in `supabase/functions/get-shared-file/index.ts` and `supabase/functions/moderate-shares/index.ts`.

The app uses the project's public publishable key in `src/lib/cloudFiles.js`. This key is designed for browser use; never put a Supabase secret or service-role key in frontend code. Access control is enforced by RLS and Storage policies. The private Storage bucket's SELECT policy allows only the authenticated-owner download operation; it deliberately rejects Storage signed-URL creation and object-list operations, so a user cannot bypass moderation by calling `createSignedUrl()` directly from browser developer tools.

### Reporting and moderation

Recipients can report a shared file without creating an account. A report stores the file metadata, selected reason, and optional explanation; it does not collect the reporter's email address. Each share link can be reported once.

The `moderate-shares` Edge Function accepts public reports and handles moderator-only review actions. The `file_moderators`, `file_reports`, and `file_sharing_blocks` tables have RLS enabled and no browser-role grants. Admin access is checked server-side against `public.file_moderators`; there is no client-side admin switch.

**Set up the first moderator**

1. Create a Cloud account in the app and sign in once.
2. In Supabase Dashboard, open **SQL Editor** for this project.
3. Replace the email below with the email address of the account you want to make a moderator, then run:

```sql
insert into public.file_moderators (user_id)
select id
from auth.users
where lower(email) = lower('moderator@example.com')
on conflict (user_id) do nothing;
```

Repeat this statement to add more moderators. Remove moderator access with:

```sql
delete from public.file_moderators
where user_id = (
  select id from auth.users where lower(email) = lower('moderator@example.com')
);
```

Moderators see a review icon in the app after signing in. They can dismiss a report or block the reported file from sharing. Blocking removes all existing share links for that file, prevents new links from being created through RLS, and prevents new downloads through the shared-file resolver. The owner's original cloud file is retained. The app refreshes block status when it regains focus and periodically while open, but the database rejects new link creation immediately even if the interface has not refreshed yet.

**Repeat-offender account moderation**

Each report shows the owner's account email, confirmed violation count, current restrictions, prior moderation history, and a suggested next step. The suggestion is advisory; moderators decide whether to apply it. Reports by themselves never count as violations. A moderator-created warning or sanction is recorded in `user_moderation_actions`.

Available account actions:

- **Warning:** records a confirmed violation without restricting the account.
- **Sharing suspension:** suspends sharing for 24 hours, 7 days, or 30 days. All existing share links are revoked, and database policies prevent direct API calls from creating new links during the suspension.
- **Permanent sharing ban:** permanently prevents new shares and revokes existing links. Uploading and using the owner's private files remains available.
- **Account suspension:** suspends cloud access for 24 hours, 7 days, or 30 days. Users can still sign in to see the notice and reason, but RLS/Storage policies block cloud-file access. Existing share links are revoked and shared-file downloads re-check the suspension status.
- **Permanent account suspension:** permanently blocks cloud data access until a moderator lifts the restriction. Sign-in remains available so the user can see the notice and contact the app owner.
- **Lift all restrictions:** removes account-level sharing or account restrictions. It does not automatically restore old share links; the user must create new ones.

A suspension expires automatically. A moderator can also lift restrictions early. The account history is retained until the Auth user is deleted; deleting the user cascades to their moderation history. A full account suspension does not delete the owner's stored files. It prevents access while the restriction is active. New shared downloads are checked on every request. Direct Storage signed-URL creation is now blocked by an operation-specific SELECT policy. URLs that were signed before that policy was added may still remain usable until their own configured expiration; Supabase notes that Storage signed URLs are not individually revocable.

The current moderation status is stored in `user_moderation_status`. Users can read only their own status; the browser cannot edit it. The audit table has no browser-role grants and is accessed only by the server-side moderation function. RLS and Storage policies enforce restrictions independently of the interface, so hiding or bypassing a button does not bypass a sanction.

### File deletion and related records

Deleting a cloud file removes its Storage object and its `user_files` metadata record. The database automatically cascades that deletion to every matching `file_shares`, `file_reports`, and `file_sharing_blocks` row. A report is not deleted just because one individual share link is revoked; it is retained until its parent file is deleted. Moderator assignments are tied to user accounts, not files, and are removed only when the corresponding Auth user is deleted.

The Storage object itself is removed through the Supabase Storage API; its internal `storage.objects` metadata is managed by Supabase and is not directly deleted by SQL.


## Run locally

```bash
npm install
npm run dev
```

## GitHub Pages

The included GitHub Actions workflow builds and deploys the site. In the repository, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.

The site is configured for:

https://bradleysouciercomputer.github.io/MUI-File-Storage/
