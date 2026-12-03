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
- Light and dark themes

## Local storage

Local files are stored in IndexedDB in the browser on the device where they are added. They are not uploaded automatically. Files do not appear in another browser or on another device. Clearing this site's browser data can remove locally stored files.

The **Import local files** action in Cloud mode copies files from the currently selected local profile to your cloud account. It does not delete the originals.

## Cloud storage

Cloud accounts use Supabase Auth, Supabase Storage, and the `public.user_files` metadata table. The `user-files` bucket is private. Row Level Security policies limit each account to its own metadata rows and objects.

The current bucket limit is **50 MB per file**. Cloud uploads larger than this are rejected by the app.

### Sharing

Use the Share action on a cloud file to create a private share link. Anyone with the link can download that one file without signing in. Links do not expire automatically, but the owner can revoke them from the Share dialog.

Shared files are resolved by the `get-shared-file` Edge Function. The function validates the link against the private `file_shares` table and issues a short-lived signed URL for the private Storage object. A signed URL that was already issued can remain usable for up to one hour after its share link is revoked; new visits to a revoked link are denied. Local-only files must be imported into Cloud before they can be shared.

### Authentication redirect setup

In Supabase Dashboard, open **Authentication → URL Configuration** and set:

- **Site URL:** `https://bradleysouciercomputer.github.io/MUI-File-Storage/`
- **Redirect URLs:** add `https://bradleysouciercomputer.github.io/MUI-File-Storage/**`

This lets email-confirmation links return to the GitHub Pages app. For local development, also add `http://localhost:5173/**` to Redirect URLs.

### Supabase schema

The production Supabase project is already provisioned. The metadata schema, sharing table, grants, and private Storage policies are documented in `supabase/setup.sql`. The deployed Edge Function source is in `supabase/functions/get-shared-file/index.ts`.

The app uses the project's public publishable key in `src/lib/cloudFiles.js`. This key is designed for browser use; never put a Supabase secret or service-role key in frontend code. Access control is enforced by RLS and Storage policies.

## Run locally

```bash
npm install
npm run dev
```

## GitHub Pages

The included GitHub Actions workflow builds and deploys the site. In the repository, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.

The site is configured for:

https://bradleysouciercomputer.github.io/MUI-File-Storage/
