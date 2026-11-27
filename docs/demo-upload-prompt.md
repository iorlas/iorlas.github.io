# Prompt: publish a demo to iorlas.com/demos

Copy everything below the line into a new session. Replace `<DEMO_SOURCE>` and `<slug>`.

---

Publish a demo to my website iorlas.com under /demos/.

**Demo to publish:** `<DEMO_SOURCE>` (folder or files). **Slug:** `<slug>` (lowercase, hyphens, e.g. `particle-field`). It becomes the URL https://iorlas.com/demos/<slug>/.

## Where the site lives
- GitHub repo: `iorlas/iorlas.github.io` (Astro + Tailwind, deployed to GitHub Pages; custom domain iorlas.com).
- Local clone: `/home/iorlas/Workspaces/iorlas.github.io`. If it is missing, run `gh repo clone iorlas/iorlas.github.io` in `/home/iorlas/Workspaces`. Then run `git checkout main && git pull`.
- Every push to `main` triggers the GitHub Actions workflow "Deploy to GitHub Pages" (`.github/workflows/deploy.yml`). It takes about 1 minute.
- Read `CLAUDE.md` ("Demos Contract") and `README.md` ("Adding a demo") in the repo before starting.

## Demo rules
1. Put the whole demo in `public/demos/<slug>/`. It must have an `index.html` at the top of that folder. Put its CSS, JS, images, fonts and data next to it or in subfolders.
2. All asset references must be relative: `style.css`, `./js/app.js`, `img/a.png`. Never use a leading `/` (that points to the site root). External CDNs are fine.
3. Add `public/demos/<slug>/demo.json`:
   ```json
   { "title": "Human title", "description": "One sentence.", "date": "YYYY-MM-DD" }
   ```
   Add `"hidden": true` only if I say it should be unlisted. A hidden demo still opens by URL.
4. Don't touch other files in the repo. Never create `public/demos/index.html`, because the list page `src/pages/demos/index.astro` generates `/demos/` automatically. `public/demos/hello/` is a hidden template you can use as a reference.
5. Keep each file under 100 MB (GitHub's limit). Don't commit `node_modules`, `.env`, or secrets. If the demo needs a build step (React, Vite, etc.), build it first and copy only the built static output. Set the bundler's base path to relative (`base: './'` in Vite) so assets resolve under `/demos/<slug>/`.

## Test locally before pushing
From the repo root:
```bash
npm ci
npm run build
python3 -m http.server 4399 -d dist
```
Run the server in the background. Then check:
- `curl -s -o /dev/null -w '%{http_code}' localhost:4399/demos/<slug>/` returns `200`.
- Every asset that `index.html` references returns `200`. Grep `src=` and `href=` in `dist/demos/<slug>/index.html` and curl each one.
- `curl -s localhost:4399/demos/ | grep 'href="/demos/<slug>/"'` matches, unless the demo is hidden.
- If a browser tool is available, open `localhost:4399/demos/<slug>/` and confirm the demo renders with no console errors.
- `npm run build` finished with no errors. The page count doesn't change, because demos are static files, not pages.

Stop the server afterwards.

## Publish
```bash
git add public/demos/<slug>
git commit -m "demo: add <slug>"
git push origin main
```
Pushing to `main` is a production deploy. That is expected for this task.

## Verify it's live
1. Watch the deploy: `gh run list --repo iorlas/iorlas.github.io --limit 1`, then `gh run watch <id> --repo iorlas/iorlas.github.io --exit-status`. It must end in success, and its `headSha` must equal `git rev-parse HEAD`.
2. Wait about 30 seconds for the CDN, then check with a cache-buster:
   - `curl -s -o /dev/null -w '%{http_code}' "https://iorlas.com/demos/<slug>/?x=$RANDOM"` returns `200`.
   - The same check returns `200` for one JS file and one image of the demo.
   - `curl -s "https://iorlas.com/demos/?x=$RANDOM" | grep '/demos/<slug>/'` matches, unless the demo is hidden.
3. If the deploy fails, or the workflow shows as `disabled_inactivity` in `gh workflow list --repo iorlas/iorlas.github.io --all`: run `gh workflow enable deploy.yml --repo iorlas/iorlas.github.io`, then `gh workflow run deploy.yml --repo iorlas/iorlas.github.io`, and verify again.

## Report back
Give me the live URL, the commit SHA, and the result of each check above.
