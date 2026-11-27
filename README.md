# iorlas.com

Personal site of Denis Tomilin. Astro + Tailwind, deployed to GitHub Pages on push to `main`.

```sh
npm ci
npm run dev      # http://localhost:4321
npm run build    # output in dist/
```

## Where things live

| Path | What |
| --- | --- |
| `src/pages/` | Pages and routes |
| `src/content/blog/{year}/{month}/{date}-{slug}.md` | Blog posts → `/blog/{date}-{slug}` |
| `src/content/trainings/`, `src/content/travel/` | Trainings and travel guides |
| `public/demos/<slug>/` | Standalone demos → `/demos/<slug>/` |
| `public/` | Static files copied as is (CNAME, PDFs, images) |
| `_archive/` | Old Docusaurus site, kept for content not yet migrated |

## Adding a demo

1. Create `public/demos/<slug>/index.html`. Put its CSS, JS and images in the same folder.
2. Reference them with relative paths (`style.css`, `img/a.png`), not `/style.css`.
3. Optionally add `demo.json` with `title`, `description`, `date` (YYYY-MM-DD), and `hidden: true` to keep it off the list.
4. Push to `main`. The demo is live at `https://iorlas.com/demos/<slug>/` and listed on `/demos/`.

`public/demos/hello/` is a hidden template to copy.
