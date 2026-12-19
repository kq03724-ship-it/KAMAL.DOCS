# KAMAL Document Control

A single-page web app for AMRAN Establishment L.L.C. to manage controlled documents (HSE and quality), review dates, document requests, and records. The interface is available in Arabic (RTL) and English (LTR).

Live site: https://kq03724-ship-it.github.io/KAMAL.DOCS/

## Files

| File | Purpose |
|------|---------|
| `index.html` | The whole app: markup, styles, and logic |
| `shim.js` | Connects the app's data calls to Supabase (table `kv`, storage bucket `files`, auth) |
| `config.js` | Public Supabase project URL and anon key |
| `viewer.js` | Shows a Word file as its pages (docx-preview 0.4.1) and other files as PDF; makes the PDF copy from the same pages with html-to-image, so it matches the view; the uploaded original is never changed |
| `bulk.js` | Tick boxes, "Select all" and the bar of actions for several files at once |
| `files.js` | Download of ticked files that cannot run twice, whole-folder download as a .zip (subfolders kept), and the "Duplicate · original in «folder»" note |
| `busy.js` | Locks a pressed action button (grey, "جارٍ…") until its work has finished |
| `sw.js`, `manifest.webmanifest` | Service worker (network first, cached app shell as fallback) and install metadata |

## Data model

Data is stored in the Supabase table `public.kv` (columns `coll`, `id`, `data` as JSON, `updated_at`). The app uses these collections:

- `docs`: controlled documents, with their current version, version history, folder, review cycle, and next review date
- `fold`: folders
- `rec`: records added through the "Records" form
- `req`: document review or addition requests
- `log`: activity log
- `trash`: deleted items
- `users`: user profiles (name and role)

Files are stored in the storage bucket `files`.

### Review cycle

The cycle is stored as a number of months and the next review date is calculated from it:

| Label (EN / AR) | Value (months) |
|------|------|
| None / بدون | 0 |
| Every 3 months / كل 3 أشهر | 3 |
| Every 6 months / كل 6 أشهر | 6 |
| Every year / كل سنة | 12 |
| Every 2 years / كل سنتين | 24 |
| Every 3 years / كل 3 سنوات | 36 |
| Every 5 years / كل 5 سنوات | 60 |

The list is defined in the `openMeta()` function in `index.html`.

## Access rules (Supabase row-level security)

- Any signed-in user can read all of `kv`.
- Any signed-in user can add to `rec`, `req`, and `log`.
- Only admins can add, change, or delete the other collections, and no one can write to `users` through the app.
- Any signed-in user can read and upload files in the `files` bucket; only admins can delete them.

## Language

- Text uses the `T` dictionary in `index.html` with `ar` and `en` sections.
- The language is stored in `localStorage` under `l`. The default is Arabic.
- The file pickers and the date picker are custom controls, so their labels follow the page language rather than the browser language.
- Dates are typed or shown as `dd/mm/yyyy` in both languages. The date picker works internally with `YYYY-MM-DD`, and the next review date is saved as a timestamp.

## Running locally

Open `index.html` in a browser, or serve the folder with any static server, for example:

```bash
python3 -m http.server 8000
```

Signing in and reading or writing data require network access to the Supabase project.

## Deployment

The site is published with GitHub Pages from the `main` branch. Merging a commit into `main` updates the live site after GitHub builds the pages, usually within a few minutes.

## Known open items

- Names of users who uploaded files are taken from the `users` collection. The function `loadNames()` is disabled because `user.profiles()` in `shim.js` returns an empty object.
- In Supabase, leaked-password protection is disabled (security advisor warning).
- Any signed-in user can read the `users` collection. Confirm that public sign-up is turned off in Supabase Auth.

## Folders and duplicates

- The top level of the folders is called "الصفحة الرئيسية" / "Home page".
- Uploading a file whose name (or content) already exists in another folder keeps the original where it is, and puts the new copy in the folder it was uploaded to, with the note "مكرر · الأصلي في «…»". The copy stores `dup: {of, folder}`.
- Reference documents are grouped by the folder they came from; each folder appears once and can be downloaded as one .zip.
