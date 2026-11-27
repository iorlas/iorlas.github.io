# iorlas.com — Personal Website

## Project Context

Denis Tomilin's personal website at iorlas.com. Astro + Tailwind (migrated from Docusaurus; old site in `_archive/`).
Brand notes: `docs/brand.md`.

## Repository

- **Repo:** github.com/iorlas/iorlas.github.io
- **Production:** https://iorlas.com (GitHub Pages, custom domain via `public/CNAME`)
- **Deployment:** GitHub Actions → GitHub Pages (push to main auto-deploys; a cron rebuild publishes future-dated posts)

## Sections

- `/` — Profile landing page
- `/blog/` — Posts (Content Collection), RSS at `/rss.xml`
- `/trainings/` — AI training programs
- `/travel/` — City travel guides
- `/demos/` — Standalone HTML/JS demos

## Tech Stack

- **Framework:** Astro (latest stable)
- **Styling:** Tailwind CSS
- **Content:** Astro Content Collections (Markdown/MDX)
- **Deployment:** GitHub Pages via GitHub Actions
- **Analytics:** Google Tag Manager (GTM-MKL37N3C — preserve from old site)

## Design Principles

- Clean, professional, not flashy
- "Consultant, insider, innovator" — not geeky/eccentric
- Mobile-responsive
- Dark/light mode support
- Fast (leverage Astro's zero-JS default)

## Content from old site worth keeping

Located in `_archive/` after migration:
- `guides/it-squad-ops/` — 9 files of real delivery methodology content
- `guides/travel/` — Turkey and Georgia travel notes (lower priority)

## Blog Publishing Contract

An automated script creates blog posts in `src/content/blog/{year}/{month}/{date}-{slug}.md`.

Example: `src/content/blog/2026/03/2026-03-25-how-ai-agents-remember.md`

Frontmatter: `title`, `date`, `description`, `tags`. Optional: `draft` (default false).
URLs: `/blog/{date}-{slug}` (folder path stripped via `generateId` in content config).
RSS feed: `/rss.xml`

## Demos Contract

Each demo is a self-contained folder `public/demos/<slug>/` with `index.html` plus its own CSS, JS and images.
Assets use relative paths. Optional `demo.json`: `title`, `description`, `date` (YYYY-MM-DD), `hidden`.
`src/pages/demos/index.astro` lists the folders at build time. Never add `public/demos/index.html` (it would clash with that page).
URL: `/demos/<slug>/`. `public/demos/hello/` is a hidden template.

## Do NOT

- Add excessive JavaScript or client-side frameworks
- Use template/generic portfolio designs
- Include any Russian location references (Denis is based in Istanbul, Turkiye)
- Over-engineer — this is a content site, keep it simple
- Skip testing deployment before merging to main
