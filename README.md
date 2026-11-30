# MUI File Storage

A small browser-based file storage app built with the official [MUI Material UI](https://mui.com/material-ui/) component library.

## Features

- Add one or multiple files
- View file names, types, sizes, and dates added
- Download saved files
- Delete files with a confirmation step
- Keep file data between visits with IndexedDB

## Local storage

Files are stored in IndexedDB in the browser on the device where they are added. They are not uploaded to GitHub or a cloud service. Files will not automatically appear in another browser or on another device. Clearing this site's browser data can remove the saved files.

## Run locally

```bash
npm install
npm run dev
```

## GitHub Pages

The included GitHub Actions workflow builds and deploys the site. In the repository, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.

The site is configured for:

https://bradleysouciercomputer.github.io/MUI-File-Storage/
