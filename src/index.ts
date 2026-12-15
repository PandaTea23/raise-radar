// raise-radar as a library, for building it into your own system.
//
//   import { run, SecClient, State, secRounds, newsRounds, linkedinCsv, pickLlm, loadConfig } from "./src/index.ts";
//
// Swap any part: a RoundsSource (your CRM's deal feed), a NetworkSource (your CRM or email contacts instead of
// the LinkedIn export), a Notifier (your Slack bot, your database). See README, "Build it into your own system".
export { run, mergeRounds, type Deps } from "./pipeline.ts";
export { loadConfig, watchIsEmpty, parseUsd, daysBefore } from "./config.ts";
export { SecClient, type Edgar, type SearchHit } from "./sec/edgar.ts";
export { parseFormD, type FormD, type FormDPerson } from "./sec/formd.ts";
export { fundTies, boardSeats, firmPartners, type FundTie, type BoardSeat } from "./sec/people.ts";
export { secRounds, roundFromFiling, findFilingFor, filingUrl } from "./sources/sec-rounds.ts";
export { newsRounds, readFeed, readStory, watchMatch, FEEDS } from "./sources/news.ts";
export { findLeads, bestLead } from "./leads.ts";
export { findPaths } from "./paths.ts";
export { linkedinCsv, readConnections } from "./network/linkedin-csv.ts";
export { pickLlm } from "./llm/index.ts";
export { claudeLlm } from "./llm/claude.ts";
export { githubModelsLlm } from "./llm/github-models.ts";
export { makeDraft, templateDraft, draftFacts } from "./draft.ts";
export { dailyFile, slackWebhook } from "./notify/basic.ts";
export { githubIssues } from "./notify/github.ts";
export { alertMarkdown, alertTitle, summaryMarkdown } from "./notify/render.ts";
export { decide } from "./decide.ts";
export { State } from "./state.ts";
export { personKey, keyOfFullName, fundStem, sameFirm, companyKey } from "./names.ts";
export type * from "./types.ts";
