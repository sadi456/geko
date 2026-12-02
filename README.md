# Geko

Office TV leaderboards from a spreadsheet upload. Drop in a CSV or Excel export, Geko matches the columns, works out the points, and every TV shows the live board.

![TV board](docs/tv-board.png)

## What's in it

| Page | What it does |
| --- | --- |
| `index.html` (TV board) | Team race, team cards, Top 10 and a row of awards, with a footer showing the logo, title, Now/Next from the schedule, and the clock. Bottom 5, rules, winning team and in-the-lead tiles can be added from the layout editor. Fits any screen size, hides the cursor, keeps the screen awake, and checks for new data every 10 seconds. Locked with a PIN. |
| `admin.html` (Settings) | Three steps: upload a file (CSV, Excel, or pasted cells), check the columns, press **Show on TVs**. Teams, scoring rules, awards, event info, look (logo, colours, title), layout and access fold away under More settings. Locked with an admin PIN. |

### Editing the layout
Move the mouse over the TV board and press **Edit layout** (admin PIN). Drag tiles to move them, drag a corner to resize, press ✕ to hide, and drag hidden tiles in from the tray. Tiles snap to a 5x6 grid and overlaps are flagged before saving. **Save** updates every TV.

### How uploads are sorted out
- Finds the header row even with title rows above it.
- Matches columns by name: person, team, points, and every number column becomes a measure.
- Reads `£12,500`, `12.5k`, `01:30:00` (minutes), `1h 30m` and similar.
- Adds up repeat rows for the same person (for example morning and afternoon exports). Columns named "Biggest…", "Highest…" or "Max…" keep the highest value instead.
- Remembers your column choices, so the next upload of the same export needs no clicks.
- Adds new teams it finds automatically.

### Scoring
Either use a Points column from the file, or set rules: *X points for every Y of a measure, up to a maximum*. For example 3 points per sale over £10K, 1 point per 100 dials, 1 point per 60 minutes of talk time up to 2.

## Try it without hosting (preview mode)
```
npm install
npm run preview        # serves /public on http://localhost:8080
```
With no server behind it, Geko saves the board in the browser. TV tabs in the same browser update straight away. PINs can be set in the Access section of Settings.

Example files with made-up people are in `samples/` (`sample-export.csv`, `sample-export.xlsx`). Rebuild them with `npm run samples`.

## Host it for real TVs (Cloudflare Workers)
1. `npx wrangler kv namespace create GEKO_KV` and paste the id into `wrangler.jsonc`.
2. Set the PINs: `npx wrangler secret put VIEW_PIN` (TVs) and `npx wrangler secret put ADMIN_PIN` (Settings). Use 6 digits or more.
3. `npm run deploy`.
4. On each TV open the site in a full-screen browser and enter the TV PIN once. Press **F** or double-click for full screen.

After 10 wrong PINs a device is locked out for 10 minutes.

For local testing of the hosted version, put `VIEW_PIN=…` and `ADMIN_PIN=…` in `.dev.vars` and run `npm run dev`.

## Code map
- `public/js/core.js` file parsing, column matching, scoring, rankings (no DOM, unit tested)
- `public/js/tv.js` TV board
- `public/js/editor.js` drag-and-drop layout editing
- `public/js/layout.js` grid helpers (snapping, overlaps, free space)
- `public/js/admin.js` Settings page
- `public/js/store.js` saving and loading (server or browser)
- `public/js/defaults.js` default settings and layout
- `public/js/demo.js` example data
- `worker/index.js` Cloudflare Worker API (`/api/health`, `/api/state`)
- `tests/` run with `npm test`

## Notes
- Excel files are read in the browser with SheetJS 0.18.5 (`public/vendor`), the newest version on npm. Newer releases are published only on the SheetJS CDN; swap the file in when convenient.
- The board is stored as one JSON document in Cloudflare KV. TVs in other regions can take up to a minute to see a change.
