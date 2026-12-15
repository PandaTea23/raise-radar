// Plain sector words -> the industry groups companies pick on their SEC Form D, and words to look for in news.

const GROUPS: Record<string, { formD: string[]; news: string[] }> = {
  software: { formD: ["Other Technology", "Computers", "Telecommunications"], news: ["software", "saas", "developer tools", "ai", "machine learning"] },
  health: { formD: ["Biotechnology", "Pharmaceuticals", "Other Health Care", "Hospitals and Physicians", "Health Insurance"], news: ["health", "healthcare", "medical", "biotech", "clinical", "therapeutics"] },
  climate: { formD: ["Other Energy", "Electric Utilities", "Energy Conservation", "Environmental Services"], news: ["climate", "energy", "battery", "grid", "solar", "carbon", "electric"] },
  fintech: { formD: ["Other Banking and Financial Services", "Insurance", "Commercial Banking", "Investment Banking"], news: ["fintech", "payments", "banking", "insurance", "lending", "finance"] },
  industrial: { formD: ["Manufacturing", "Agriculture", "Airlines and Airports"], news: ["manufacturing", "industrial", "robotics", "hardware", "factory", "supply chain", "logistics", "defense"] },
  consumer: { formD: ["Retailing", "Restaurants", "Lodging and Conventions", "Tourism and Travel Services", "Other Travel"], news: ["consumer", "retail", "ecommerce", "food", "travel", "brand"] },
  services: { formD: ["Business Services"], news: ["marketplace", "staffing"] },
  other: { formD: ["Other"], news: [] },
};

const ALIAS: Record<string, string> = {
  tech: "software", ai: "software", saas: "software", "b2b software": "software", devtools: "software", cybersecurity: "software", security: "software",
  bio: "health", biotech: "health", healthcare: "health", medtech: "health", pharma: "health",
  energy: "climate", cleantech: "climate", "climate tech": "climate",
  finance: "fintech", insurtech: "fintech", insurance: "fintech", payments: "fintech",
  manufacturing: "industrial", robotics: "industrial", hardware: "industrial", logistics: "industrial", "supply chain": "industrial", defense: "industrial", agriculture: "industrial",
  retail: "consumer", ecommerce: "consumer", food: "consumer", travel: "consumer",
  "business services": "services",
};

export function resolveSector(word: string): string | undefined {
  const w = word.trim().toLowerCase();
  return GROUPS[w] ? w : ALIAS[w];
}

/** Form D industry groups for your sectors. Unknown words are left for news matching. */
export function formDGroups(sectors: string[]): string[] {
  const out = new Set<string>();
  for (const s of sectors) for (const g of GROUPS[resolveSector(s) ?? ""]?.formD ?? []) out.add(g);
  return [...out];
}

/** Words that mark a news story as in your sectors: each sector's own word, its aliases, and its news words. */
export function newsWords(sectors: string[], keywords: string[]): string[] {
  const out = new Set<string>(keywords.map((k) => k.toLowerCase()));
  for (const s of sectors) {
    out.add(s.toLowerCase());
    const g = resolveSector(s);
    for (const w of GROUPS[g ?? ""]?.news ?? []) out.add(w);
  }
  return [...out].filter(Boolean);
}

export const SECTOR_NAMES = Object.keys(GROUPS);
