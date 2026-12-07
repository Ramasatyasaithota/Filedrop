# FileDrop (temporary Apps Script version)

Personal large-file sharing on Google Drive. Files upload straight from the browser to Drive in 8 MB chunks with retries, so big files work.

## Setup (5 minutes)

1. Go to script.google.com and create a New project, named FileDrop.
2. Replace the contents of `Code.gs` with the `Code.gs` file here.
3. Add a new HTML file named `index` (no extension) and paste in `index.html`.
4. Project Settings, tick "Show appsscript.json manifest file", then paste in `appsscript.json`.
5. Deploy, New deployment, type Web app. Execute as: **User accessing the web app**. Who has access: Anyone with a Google account (or Only myself for private use).
6. Open the web app URL and accept the permissions.
7. Optional: in the editor, run `setupCleanup` once to auto-delete expired files daily.

## Notes

- Each person uploads to their own Drive, in a folder named FileDrop, using their own storage (15 GB free).
- Do not change "Execute as" to "Me": the page uses the OAuth token, which would then belong to you.
- Recipients open the Drive link, no sign-in needed.
- Limits: Drive's daily upload quota (about 750 GB per account) and the 15 GB free storage.

## GitHub branches

Keep these files in a repo: `main` (stable), `dev` (testing), `feature/...` (each change). Use `clasp` to push to Apps Script later.

## Next: Cloudflare version

R2 storage, Workers API, Pages frontend, Cloudflare Access for login.
