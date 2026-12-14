# cricforgeek — notes for Claude

Cricket stats, rebuilt every night from [Cricsheet](https://cricsheet.org) and published as a static site. There is no server and no database. Read `README.md` for what the pages do, and `SECURITY.md` for how the site is locked down. This file is how to work in the repo without undoing those choices.

When you change behaviour, add a short line to the decisions log at the bottom: what changed, why, and the pull request if there is one.

## Build, run, test

```bash
# Pipeline tests. No Cricsheet download.
cd pipeline && python3 -m pytest tests

# Site. Needs Node 22. `npm run build` is the check (typecheck, Vite, prerender).
cd web && npm ci && npm run dev     # http://localhost:5173
cd web && npm run build             # prerender skips itself when dist/data has no meta.json

# Live Worker. Node's type stripper runs the simulated match day.
cd worker && npm ci && npm run typecheck && npm test
```

A full data build needs the Cricsheet archive and about 8 GB of RAM. It takes a few minutes. Generated JSON is not committed, so a local `web/public/data` only exists after this:

```bash
curl -LO https://cricsheet.org/downloads/all_json.zip
curl -LO https://cricsheet.org/register/people.csv
cd pipeline && pip install -r requirements.txt
python -m cricforgeek.build --zip ../all_json.zip --people ../people.csv --work ../work --out ../web/public/data
```

The nightly job is `.github/workflows/nightly.yml`. It downloads the archive, runs the pipeline, builds `web/`, and deploys `web/dist` to GitHub Pages. The live scores Worker is `.github/workflows/worker.yml` and deploys only when `worker/**` changes on `main`.

## Conventions

- Pin dependencies exactly. `web/package.json`, `worker/package.json` and `pipeline/requirements.txt` use versions with no `^`, `~` or range. Refresh the lockfile in the same commit.
- Pin GitHub Actions to a commit SHA, with the version in a comment (`actions/checkout@<sha> # v4`). Dependabot is what moves those SHAs.
- Do not commit generated data. `web/public/data/`, `web/dist/`, `work/`, `*.zip` and `people.csv` are gitignored. The site reads JSON the nightly build uploads; it does not read files from git.
- Write labels in plain English. A number on the page should say what it is ("Impact", "runs above average"), and the glossary in `web/src/lib/geek.ts` is the wording to keep. Do not invent abbreviations for the UI.
- Settings and pinboards live in the browser's `localStorage` only. Do not add accounts, cookies, or a backend to store them.
- The UI is React and D3 in `web/`. The pipeline is Python and DuckDB in `pipeline/cricforgeek/`. The live feed is a Cloudflare Worker in `worker/`, with the rules that can be tested kept in `worker/src/logic.ts` so they do not need Worker APIs.

## Metrics

These are the definitions the pages and the methodology use. Change the code and the wording together.

- **Impact.** Runs above what an average player produces in the same format, innings, over, wickets and era, minus the run cost of getting out more often than expected. Bowling impact is the mirror (runs saved, plus the value of extra wickets).
- **Win probability added (WPA).** How much a player's balls moved their side's chance of winning. Limited-overs only. +1.00 is one whole win over the career.
- **Context-adjusted average.** Each innings is weighted by how hard the opposition was to score against that year and how easy the ground is. Bowling is the other way round: runs conceded count less against a strong batting side and at a high-scoring ground.
- **Par score.** The chase total scaled by resources still left (overs and wickets), from cricforgeek's own table, not the official ICC table.
- **Inferred pitch zones.** There is no ball-tracking. Zones are inferred from how a batter gets out and how they score, against the format's baseline. Weights are in `pipeline/cricforgeek/seeds/zones.json`.
- **Home and away.** Internationals only. Home is the side that plays the most internationals at that ground.
- **Coverage.** Tests, ODIs and T20Is have official match numbers. A missing number is a match Cricsheet does not have. Afghanistan is a full member and is absent entirely: Cricsheet publishes no Afghanistan matches.

## QA labs

Heavy or live-site checks are not part of `main`. They live on throwaway branches whose workflow runs only when that branch is pushed, then writes a report onto a results branch. Examples already in the remote history: `qa` → `qa-results`, `photo-check` → `photo-check-results`, `check-done` (reads the live site and changes nothing), `vision-ci` → `vision-results`.

Use the same shape for a one-off check: a branch that is not `main`, a workflow whose `on.push.branches` is only that branch, and a results branch for the output. Do not merge the lab branch, do not add its workflow to the nightly file, and delete the branch when the question is answered. Results branches can stay until someone replaces them; they are force-pushed.

## Domain

The site is https://cricforgeek.site (`web/public/CNAME`). The `www` DNS record points at `dmkartikey.github.io`.

## Decisions

- **#15 (merged).** Search, the players directory and compare were printing a Wikidata nickname (`Thala`, `Lala`) because the common name had been removed from the front of the alias list. The name that is printed is the Wikidata label or a longer same-surname form. Nicknames stay in the alias string so they still find the player.
- **#16.** Afghanistan is a full member, but Cricsheet has no Afghanistan matches, so the side never appeared and Afghan players were filed under ICC World XI (the most common international side in the files we do have). Search skips composite sides such as World XI. The Teams page lists Afghanistan with a note, and Methodology says the matches are missing.
- **#17.** The "next milestone" chip used the latest year of any format, so a player who had left T20Is but still played Tests was told they were 37 runs from 4,000 T20I runs. The chip is shown only when they have an international in that format within about the last 12 months. Kohli's T20I retirement in 2024 is the case; Cricsheet is short of his official 4,188 runs.
- **#18.** On 27 and 28 Nov 2026 Cricsheet returned HTTP 200 with a 12 KB non-zip, and the nightly build died on `BadZipFile`. The download is checked with `unzip -tq` and a 10 MB minimum, retried, and replaced with the last good zip from the Actions cache. A failed build does not deploy. A second cron (14:17 UTC) covers a missed morning, and a gate skips it when a build has already succeeded that UTC day. A failure opens or updates one GitHub issue. Dispatching the workflow from the Worker cron would also cover a missed day, but that needs a GitHub token in the Worker, which was not added.
- **#19.** The live feed credited both innings to the first name when the label was `Gambia,Mali Inning 1`. The text before ` Inning` is parsed, and when it names both sides the innings alternate.
- **#20.** `worker/` was not in Dependabot. Minor and patch updates are now grouped per ecosystem; a major stays its own pull request. `react-router-dom` moved from 7.18.4 to 7.18.7 (two high advisories, still 7.x). `wrangler` moved from 4.149.0 to 4.173.1, which clears `undici`, `ws` and `miniflare` and stays on major 4. The 13 Dependabot pull requests that were already open were left open.
- **#21.** Inline links are underlined, because accent on the body text is only about 1.1:1 (light) and 1.3:1 (dark). Light-theme gold is `#7A5608` so `.otd-y` and `.fs-rate` clear WCAG AA. The player tablist, scroll panels, search, the menu button and a few icon-only controls have a role and a name. Scorecard and stat-band headings no longer skip from `h1` to `h3`.
