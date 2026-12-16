// Shared shapes. Everything a fork might plug into is an interface here.

export interface Me {
  name: string;
  pitch: string;          // one line: what you do and why you want to meet investors
}

export interface Watch {
  sectors: string[];      // plain words: software, health, climate, fintech, industrial, consumer...
  keywords: string[];     // words to look for in funding news: logistics, freight, robotics...
  minUsd?: number;
  maxUsd?: number;
  states: string[];       // US state codes for SEC filings: CA, NY. Empty = anywhere.
  firms: string[];        // always alert when one of these firms' partners joins a board or leads
  companies: string[];    // always alert when one of these companies raises
  ignore: string[];       // skip rounds whose company or story mentions these words
  lookbackDays: number;
  feeds: string[];        // extra RSS feeds to read (added to the built-in ones)
}

export interface Config {
  root: string;           // folder holding watch.yml, network/ and state/
  me: Me;
  watch: Watch;
  dryRun: boolean;
  env: Record<string, string | undefined>;
  today: string;          // YYYY-MM-DD
}

export interface Source {
  kind: "sec" | "news";
  url: string;
  title?: string;
  date?: string;
  text?: string;          // article text or summary, used only for reading the round, never stored
}

export interface Director {
  name: string;
  key: string;
  city?: string;
  state?: string;
  officer: boolean;       // also an executive officer (usually a founder)
  isNew: boolean;         // not on the company's earlier SEC filings
  clarification?: string;
}

export interface NamedPartner {
  name: string;
  firm?: string;
  joinsBoard?: boolean;
  quote?: string;         // the sentence that names them, as evidence
}

export interface Round {
  id: string;
  company: string;
  companyKey: string;
  cik?: string;
  date: string;           // SEC filing date or news date
  amountUsd?: number;
  amountNote?: string;
  stage?: string;
  sector?: string;
  city?: string;
  state?: string;
  leadFirms: string[];    // firms named as leading the round in the news
  namedPartners: NamedPartner[];
  directors: Director[];  // from the SEC filing
  watchedPartners?: { key: string; name: string; firm: string }[];   // people on this filing who are partners at a firm you watch
  earlierFilings?: number;
  sources: Source[];
  why: string[];          // why it matched your watch list
}

export type Confidence = "confirmed" | "likely" | "unknown";

export interface LeadGuess {
  person?: string;        // empty when only the firm is known
  personKey?: string;
  firm?: string;
  confidence: Confidence;
  joinedBoard: boolean;
  evidence: string[];
  states?: string[];      // where filings place this person: tells apart people with the same name
}

export interface Contact {
  name: string;
  key: string;
  url?: string;
  email?: string;
  company?: string;
  position?: string;
}

export interface Path {
  kind: "direct" | "portfolio-founder" | "co-director" | "colleague" | "suggested" | "cold";
  strength: number;       // 1 = strongest
  via?: Contact & { relation: string };
  evidence: string[];
  check?: string;         // a caveat to check before using the path, e.g. matched by name only
}

export interface Draft {
  to: string;
  subject: string;
  body: string;
  blurb: string;          // a short note the introducer can forward
  by: "llm" | "template";
}

export interface Alert {
  id: string;
  round: Round;
  leads: LeadGuess[];
  paths: Path[];
  draft?: Draft;
  mutualsUrl?: string;    // LinkedIn search the user opens themselves to see mutual connections
  questions: string[];    // edge cases for the person to decide
}

export interface RunSummary {
  date: string;
  since: string;
  alerts: Alert[];
  looked: { secFilings: number; newsStories: number; rounds: number; noLead: number; seen: number; filtered: number; failed: number };
  problems: string[];
}

// ---- adapter interfaces: a fork can swap any of these ----

export interface RoundsSource {
  name: string;
  find(cfg: Config, since: string): Promise<Round[]>;
}

export interface NetworkSource {
  name: string;
  contacts(): Promise<Map<string, Contact>>;
}

export interface Notifier {
  name: string;
  send(summary: RunSummary, cfg: Config): Promise<void>;
}

export interface Extraction {
  isFundingNews: boolean;
  company: string;
  amountUsd: number | null;
  stage: string | null;
  leadFirms: string[];
  partners: { name: string; firm: string | null; joinsBoard: boolean; quote: string }[];
}

export interface DraftFacts {
  me: Me;
  company: string;
  amount?: string;
  partner?: string;
  firm?: string;
  joinedBoard: boolean;
  via?: { name: string; relation: string };
}

export interface Llm {
  name: string;
  extract(text: string, title: string): Promise<Extraction | null>;
  draft(facts: DraftFacts): Promise<{ subject: string; body: string; blurb: string } | null>;
}
