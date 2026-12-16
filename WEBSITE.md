# stashcall.com: the website

Four plain pages in `website/public`: home, support, privacy policy and a
"not found" page. Cloudflare serves them straight from GitHub, so a merged
change to those files goes live on its own a minute or two later. Nothing
to install or build.

- https://stashcall.com/privacy: the privacy policy (App Store and Play
  Store both ask for this link).
- https://stashcall.com/support: the support page (App Store "Support URL").

The app links to both from Settings → Help and privacy.

## One-time setup (about 10 minutes, all in a browser)

### 1. Connect the repo

1. Sign in at dash.cloudflare.com.
2. Left menu: **Compute (Workers)** → **Workers & Pages** → **Create**.
3. Choose **Import a repository** (under Workers). If asked, connect
   GitHub and let Cloudflare see the **StashCall** repository.
4. Pick **StashCall**. On the next screen:
   - **Project name**: `stashcall-website`
   - **Build command**: leave empty
   - **Deploy command**: `npx wrangler deploy` (the default)
   - **Root directory** (may be under **Advanced settings**): `website`.
     This matters: without it Cloudflare tries to install the whole app.
   - Keep the project name exactly `stashcall-website`; it must match
     the name in `website/wrangler.jsonc`.
5. **Deploy**. When it's done it shows a link ending in `workers.dev`.
   Open it and check the home page shows.

### 2. Put it on stashcall.com

1. Open the new **stashcall-website** Worker → **Settings** →
   **Domains & Routes** → **Add** → **Custom domain**.
2. Type `stashcall.com` → **Add domain**.
3. Do it once more for `www.stashcall.com`.

If Cloudflare says a DNS record already exists for the name, open
**stashcall.com → DNS → Records**, delete only the **A**, **AAAA** or
**CNAME** record named `stashcall.com` (or `www`), and add the domain
again. Never delete the **MX** or **TXT** records: they carry
hello@stashcall.com.

After a few minutes https://stashcall.com/privacy shows the policy.

## Changing the pages

Edit the `.html` files in `website/public` (or ask Claude) and merge.
Cloudflare redeploys by itself. Change the "Last updated" date on the
privacy page whenever its meaning changes, and keep it in step with the
app: anything new that leaves the phone (a new service, a new kind of
data) needs a line there before release.
