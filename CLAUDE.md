# cricforgeek — notes for Claude

Cricket stats, rebuilt every night from [Cricsheet](https://cricsheet.org) and published as a static site. There is no server and no database. Read `README.md` for what the pages do, and `SECURITY.md` for how the site is locked down. This file is how to work in the repo without undoing those choices.

When you change behaviour, add a short line to the decisions log at the bottom: what changed, why, and the pull request if there is one.

## Build, run, test

```bash
# Run each line from the repo root. The parentheses keep every `cd` inside its own line.
# Pipeline tests. No Cricsheet download. pytest is not in requirements.txt, so install it beside them.
(cd pipeline && python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt pytest && python -m pytest)
# A tiny non-zip fails. CRICSHEET_MIN_BYTES lowers the 100 MB floor for a real but small zip.
bash pipeline/scripts/validate_cricsheet_zip.sh all_json.zip

# Site. Node 22. `npm test` is the milestone check; `npm run build` typechecks, builds and prerenders.
(cd web && npm ci && npm run dev)   # http://localhost:5173
(cd web && npm test)
(cd web && npm run build)           # prerender skips itself when dist/data has no meta.json

# Live Worker. Needs Node 22.19 or newer: the tests run under node --experimental-strip-types.
(cd worker && npm ci && npm run typecheck && npm test)
```

A full data build needs the Cricsheet archive and about 8 GB of RAM. It takes a few minutes. Generated JSON is not committed, so a local `web/public/data` only exists after this:

```bash
curl -LO https://cricsheet.org/downloads/all_json.zip
curl -LO https://cricsheet.org/register/people.csv
cd pipeline && pip install -r requirements.txt
python -m cricforgeek.build --zip ../all_json.zip --people ../people.csv --work ../work --out ../web/public/data
```

The nightly job is `.github/workflows/nightly.yml`. It downloads the archive and `people.csv`, runs the pipeline, builds `web/`, and deploys `web/dist` to GitHub Pages. `notify` is the only job with `issues: write`. It opens an issue when the gate, build, or deploy fails or is cancelled. The live scores Worker is `.github/workflows/worker.yml` and deploys only when `worker/**` changes on `main`. Market odds are off: `ODDS_ENABLED` is `"false"` in `worker/wrangler.toml`.

Repository secrets, by name only: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CRICDATA_KEY`, `ODDS_API_KEY`. Do not put a value in this file, in a commit, or in a log.

The Worker is on free plans with a small budget: about 100 CricketData calls a day, and a scorecard costs 10 of those, plus about 500 odds credits a month. Odds are disabled (`ODDS_ENABLED=false`), so that budget is not being spent. `npm test` in `worker/` does not call the live APIs. Do not point a local run at the real keys just to see a score.

## Conventions

- Pin dependencies exactly. `web/package.json`, `worker/package.json` and `pipeline/requirements.txt` use versions with no `^`, `~` or range. Refresh the lockfile in the same commit.
- Pin GitHub Actions to a commit SHA, with the version in a comment (`actions/checkout@<sha> # v4`). Dependabot is what moves those SHAs.
- Do not commit generated data. `web/public/data/`, `web/dist/`, `work/`, `*.zip` and `people.csv` are gitignored. The site reads JSON the nightly build uploads; it does not read files from git.
- Write labels in plain English. A number on the page should say what it is ("Impact", "runs above average"), and the glossary in `web/src/lib/geek.ts` is the wording to keep. Do not invent abbreviations for the UI.
- Settings and pinboards live in the browser's `localStorage` only. Do not add accounts, cookies, or a backend to store them.
- The net analyser is `web/src/nets/`. Everything in `nets/core/` is plain TypeScript with no browser APIs, tested by `web/scripts/nets.test.ts` on simulated players with known answers; keep it that way. Model files are fetched at build time by `web/scripts/nets-assets.mjs`, pinned by SHA-256, and never committed. Videos never leave the device: do not add an upload.
- The UI is React and D3 in `web/`. The pipeline is Python and DuckDB in `pipeline/cricforgeek/`. The live feed is a Cloudflare Worker in `worker/`, with the rules that can be tested kept in `worker/src/logic.ts` so they do not need Worker APIs.

## Metrics

These are the definitions the pages and the methodology use. Change the code and the wording together.

- **Impact.** Runs above what an average player produces in the same format, innings, over, wickets and era, minus the run cost of getting out more often than expected. Bowling impact is the mirror (runs saved, plus the value of extra wickets).
- **Win probability added (WPA).** How much a player's balls moved their side's chance of winning. Limited-overs only. +1.00 is one whole win over the career.
- **Context-adjusted average.** Each innings is weighted by how hard the opposition was to score against that year and how easy the ground is. Bowling is the other way round: runs conceded count less against a strong batting side and at a high-scoring ground.
- **Par score.** The chase total scaled by resources still left (overs and wickets), from cricforgeek's own table, not the official ICC table.
- **Inferred pitch zones.** There is no ball-tracking. Zones are inferred from how a batter gets out and how they score, against the format's baseline. Weights are in `pipeline/cricforgeek/seeds/zones.json`.
- **Home and away.** Internationals only. Home is the side that plays the most internationals at that ground.
- **Coverage.** Tests, ODIs and T20Is have official match numbers. A missing number is a match Cricsheet does not have. Afghanistan is a full member and Cricsheet withholds those matches, so opponents' records miss those games too.

## QA labs

Heavy or live-site checks are not part of `main`. They live on throwaway branches whose workflow runs only when that branch is pushed. Branches in the remote history that follow this shape include `qa`, `photo-check` and `vision-ci`, each with a workflow of its own and a results branch for the output.

Use the same shape for a one-off check: a branch that is not `main`, and a workflow whose `on.push.branches` is only that branch. Do not merge the lab branch, and do not add its workflow to the nightly file. Delete the branch when the question is answered.

## Domain

The site is https://cricforgeek.site (`web/public/CNAME`). The `www` DNS record points at `dmkartikey.github.io`.

## Decisions

This file is meant to merge after #16–#21. The log below is the behaviour of the repo once those are in, not a list of work still open.

- **#15.** Search, the players directory and compare print a Wikidata label or a longer same-surname form, not a nickname (`Thala`, `Lala`). Nicknames stay in the alias string so they still find the player.
- **#16.** Cricsheet withholds Afghanistan matches, so opponents' records miss those games. Search skips composite sides such as ICC World XI. The men's Teams page lists Afghanistan without a record. Compare and the player card use the same skip when they pick a side from the team list. The players directory shows the search team.
- **#17.** The next-milestone chip needs an international in that format. Men: about 24 months for Tests, about 12 for ODIs and T20Is. Women get twice that, because ODIs come in short series and Tests are only occasional. A season with no day is dated 31 December of its year, and the window is measured from that date. `cd web && npm test` covers this, and the nightly job runs it before the site build.
- **#18.** The match archive must pass `unzip -tq` and a size floor (`pipeline/scripts/validate_cricsheet_zip.sh`): 100 MB, or half the cached zip when that is smaller. `people.csv` must start with `identifier` and have at least 10,000 data rows when there is no cache, or about 90% of the cached row count (`pipeline/scripts/validate_people_csv.sh`). Both downloads use `curl -fsSL` with connect and total timeouts. A first run with no cache builds from the fresh files. A bad download of either file uses the last copy that passed. The two files are saved together, keyed by both hashes, only after the pipeline and the audit. The afternoon cron (14:17 UTC) builds again while the `nightly-failure` issue is open, or when the last success did not skip the echo step `Mark a stale Cricsheet download`. A GitHub lookup error does not skip the build. `notify` is the only job with `issues: write`. It opens the failure issue when `gate`, `build`, or `deploy` fails or is cancelled, notes a cached publish, and closes the issue only after a fresh archive and registry are deployed. No GitHub token was added to the Worker.
- **#19.** When an innings label names both sides (`Gambia,Mali Inning 1`), odd innings go to the first name and even innings to the second. The score row has no toss. A follow-on, where the same side bats again, is not detected. A missing or non-string innings label falls back to the side at that index and does not throw.
- **#20.** `worker/` is in Dependabot. Minor and patch updates are grouped per ecosystem; a major stays its own pull request. `react-router-dom` is 7.18.7. `wrangler` is 4.173.1. The worker needs Node 22.19 or newer.
- **#21.** Prose links are underlined. Accent against the body text is 2.55:1 in the light theme (`#0F6B4F` on `#13202B`) and 1.91:1 in the dark theme (`#3BBF8C` on `#E8EADF`). Names inside tables underline on hover or focus. Light-theme gold is `#7A5608`. The "New" badge uses the surface colour so it clears 4.5:1 on that gold. Scroll regions take their own heading. A region with nothing else to tab to is in the tab order, and the sideways-scrolling tables on a team page are too. The player card's accessible name starts with the tier and rating printed on it. The stat drawer traps Tab and returns focus when it closes.
- **Net analyser.** `/nets` analyses a bowler's or batter's technique from video, in the browser, with MediaPipe Pose (BlazePose GHUM, heavy or full model). No server: it keeps the site static and the video private. YouTube clips are recorded from the screen (the user shares the tab, cropped to the player) because a page cannot read a YouTube player's pixels and downloading breaks YouTube's terms. Each measurement is reported only for the camera angle that can show it, with a confidence. Elbow legality is not attempted: 2D phone video cannot measure it. Ball and bat tracking are not attempted yet.
