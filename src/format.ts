export const usd = (n?: number) =>
  n === undefined ? "?" : n >= 1e9 ? `$${+(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${+(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}k`;

/** Text from filings or the web, made safe for GitHub/Slack markdown: no HTML, no @mentions, no ping-able #refs. */
export const safe = (s: string | undefined) =>
  (s ?? "").replace(/[<>]/g, "").replace(/@/g, "@​").replace(/(^|\s)#(\d)/g, "$1#​$2");

/** "Parnassus Labs, Inc." -> "Parnassus Labs" for use in sentences. */
export const shortName = (s: string) => s.replace(/,?\s+(inc|incorporated|corp|corporation|llc|l\.l\.c|ltd|limited|pbc|co)\.?$/i, "").trim();

/** "SAN FRANCISCO" -> "San Francisco". */
export const titleCase = (s?: string) => (s && s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s ?? "");
