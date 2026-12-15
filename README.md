# raise-radar

Every morning it tells you:

> **Acme Robotics raised $12M.** Jane Park of Harbor Ventures joined the board.
> You know Sam Rivera, who runs Beta Freight, where Jane is also on the board.
> Here's a draft asking Sam for an intro. Reply **yes** or **no**.

It finds the round, works out which partner led it or joined the board, finds who you know who can introduce you, and writes the ask. You decide, and you send it yourself. It never sends anything for you.

It's built for one person at a time: your own watch list, your own network file and your own private copy. There is no shared database. It only looks things up for what you watch.

**It costs $0 to run.** It uses public SEC filings, public news feeds, GitHub's free scheduler and GitHub's free AI models. Paid add-ons are optional (see [Costs](#costs)).

---

## How it works

1. **Finds rounds** that match your `watch.yml` from two places:
   - **SEC Form D filings.** Every US startup raise files one within about 15 days. The filing lists the company's directors.
   - **Funding news.** TechCrunch, Crunchbase News and PR Newswire feeds, plus [Exa](https://exa.ai) search if you add a key. News arrives earlier and often names the lead.
2. **Works out the lead partner** and says how sure it is:
   - **confirmed**: two sources agree. Examples: the news names the partner and the SEC lists them on that firm's funds; or a *new* director on the company's filing appears on one firm's fund filings, from the same city.
   - **likely**: one source.
   - **unclear**: it is never shown as a lead. A partner is never guessed from the firm name.
3. **Finds your way in**, strongest first:
   1. you know the partner
   2. you know a founder whose board the partner sits on
   3. you know someone on a board with the partner
   4. you know someone at their firm

   Each path says *why* it exists (for example "both on Beta Freight's SEC filing"). There is also a link to LinkedIn's "mutual connections" search, which you open yourself.
4. **Drafts the ask**: an intro request to your contact, or a direct note to the partner if no one connects you. It includes a two-line blurb your contact can forward.
5. **Asks you.** Each round becomes an issue in your private GitHub copy, so GitHub notifies you by email or phone. Reply `yes` to get the final text with an email link. You can add your own wording after `yes` to replace the draft. Reply `no`, or close the issue, to skip.

Rounds where no lead partner can be found are counted but not shown, unless you watch that company or firm by name.

## Set up (about 10 minutes)

1. **Make your own private copy.** Click **Use this template → Create a new repository → Private**.
   - Don't fork. A fork of a public repo is public, and GitHub doesn't run schedules in forks.
   - The daily run refuses to run in a public copy, because alerts name people you know.
2. **Add one secret.** Go to **Settings → Secrets and variables → Actions → New repository secret**:
   - `SEC_USER_AGENT` = your name and email, e.g. `Jane Doe jane@example.com`. The SEC asks every caller to identify themselves.
3. **Fill in `watch.yml`.** Edit it on GitHub. It starts empty, and nothing runs until you fill it in. Example:
   ```yaml
   me:
     name: Jane Doe
     pitch: software that plans labor for warehouses
   watch:
     sectors: [software, industrial]
     keywords: [logistics, warehouse]
     round_size: { min: 3M, max: 60M }
     firms: [Harbor Ventures]
   ```
4. **Add your network** (optional, but it is what turns "cold" into "via Sam"):
   - On LinkedIn: **Settings → Data privacy → Get a copy of your data → Connections**.
   - In your private copy: **Add file → Upload files** into `network/` as `Connections.csv`. Or base64 it into a secret named `LINKEDIN_CONNECTIONS_CSV_B64` if it's under 48 KB.

   > **Request your export before December 20, 2026.** Exports requested after that date carry only names, profile links and dates. Older exports also include each connection's company, title and (often) email, which finds more paths. Both formats work.
5. **Test it.** Go to **Actions → daily → Run workflow**. The test box is ticked by default. The run's summary page shows what it would have alerted. Nothing is sent or saved.

After that it runs every morning on its own. Change the time in `.github/workflows/daily.yml`.

## Costs

| | What you get | Cost |
|---|---|---|
| **Default** | SEC filings + news feeds, rule-based reading, template drafts | $0 |
| | + GitHub Models in Actions (automatic): an AI model reads stories and writes drafts | $0 (rate-limited) |
| `ANTHROPIC_API_KEY` secret | Claude reads stories and writes drafts | about $5–15/month on the default `claude-opus-5-5`; under $1 on `claude-haiku-5-5` (set the variable `ANTHROPIC_MODEL`) |
| `EXA_API_KEY` secret | News search beyond the feeds | pay per search, about 5–10 searches a day; new accounts start with free credit |
| `SLACK_WEBHOOK_URL` secret | A morning summary in Slack | $0 |

Everything turns on when its key exists. There are no settings to flip. Private repos get 2,000 free Actions minutes a month, and a daily run uses about 1–2.

With Claude on Opus or Sonnet, refusal fallbacks are on: if a request is declined, Anthropic retries it on a fallback model. Haiku has none.

## Run it on your own computer

Needs Node 22.18 or newer.

```sh
npm install
export SEC_USER_AGENT="Jane Doe jane@example.com"
node src/cli.ts doctor                       # checks setup, says what's missing
node src/cli.ts run --dry-run                # what it would alert today (writes out/<date>.md and .json)
node src/cli.ts run --dry-run --days 14      # look further back
node src/cli.ts lookup person "Jane Park"    # her funds, her boards, your paths to her
node src/cli.ts lookup company "Acme"        # latest filing, its board, likely lead
```

## Build it into your own system

Every part sits behind a small interface in [`src/types.ts`](src/types.ts), and [`src/index.ts`](src/index.ts) exports them all. Replace any part without touching the rest:

| Swap | Interface | Ships with | Examples you might plug in |
|---|---|---|---|
| Where rounds come from | `RoundsSource` | SEC Form D, news feeds | your CRM's deal feed, a paid data API |
| Who you know | `NetworkSource` | LinkedIn export | your CRM contacts, your email contacts, Affinity |
| Where alerts go | `Notifier` | GitHub issues, daily file, Slack | your Slack bot with buttons, your database, email |
| The AI | `Llm` | Claude, GitHub Models, none | any model |

```ts
import { run, loadConfig, SecClient, State, secRounds, newsRounds, pickLlm } from "./src/index.ts";
import type { NetworkSource, Notifier } from "./src/index.ts";

const myCrm: NetworkSource = {
  name: "my CRM",
  async contacts() {
    // Map of "first|last" -> { name, key, email, company, position, url }
    return new Map(/* ... */);
  },
};
const toMyDb: Notifier = { name: "db", async send(summary) { /* save summary.alerts */ } };

const cfg = loadConfig(process.cwd());
const edgar = new SecClient(process.env.SEC_USER_AGENT, ".cache/sec");
const state = new State(process.cwd());
const llm = pickLlm(process.env);
const problems: string[] = [];
await run(cfg, {
  edgar, state, llm, problems,
  network: myCrm,
  sources: [secRounds(edgar, state), newsRounds(llm, problems)],
  notifiers: [toMyDb],
});
```

`out/<date>.json` has every alert as plain data if you'd rather read files.

## What it can't do (yet)

- **A Form D shows the board, not who led.** "Joined the board this round" is strong evidence. Without news, the lead can still be a board member from an earlier round.
- **Many startups file their industry as "Other".** Sector search misses them. Watching firms and companies by name, and the news, cover most of the gap.
- **Fund investors (LPs) are mostly not public.** A fund's own Form D lists its partners, not who put money in. Public pension reports cover some, but this doesn't read them yet.
- **Filings arrive up to 15 days after a round closes**, and some companies never file. News fills the gap when it exists.
- **Rule-based reading only catches clearly written stories.** Add GitHub Models (free) or Claude to read the rest.

## Privacy and rules

- **Nothing is sent for you.** You copy the final text or click the email link.
- **Your data stays in your private copy:** your network file, watch list and decisions. Article text is used to read the round and then dropped.
- **LinkedIn:** it reads only the export LinkedIn gives you. It doesn't log in, scrape or automate LinkedIn, because LinkedIn's User Agreement (section 8.2) forbids that. The "mutual connections" link is a normal search you open yourself.
- **SEC:** requests identify you (`SEC_USER_AGENT`), stay under the SEC's 10-per-second limit, and only look up what you watch. A daily run makes 30–60 requests.
- **Public copies don't run.** If your copy is public, the run stops before doing anything.

## License

MIT
