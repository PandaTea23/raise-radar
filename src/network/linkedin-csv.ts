// Your 1st-degree LinkedIn connections, from LinkedIn's own data export (Settings -> Data privacy ->
// Get a copy of your data -> Connections). Exports requested from Dec 20 2026 carry only name, profile URL and
// connection date; older ones also have email, company and position. Both work.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { keyOfFullName, personKey } from "../names.ts";
import type { Contact, NetworkSource } from "../types.ts";

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function readConnections(text: string): Map<string, Contact> {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  const start = rows.findIndex((r) => r[0]?.trim().toLowerCase() === "first name");
  const out = new Map<string, Contact>();
  if (start < 0) return out;
  const head = rows[start].map((h) => h.trim().toLowerCase());
  const col = (r: string[], name: string) => { const i = head.indexOf(name); return i >= 0 ? r[i]?.trim() || undefined : undefined; };
  for (const r of rows.slice(start + 1)) {
    const first = col(r, "first name"), last = col(r, "last name");
    const key = personKey(first, undefined, last) ?? keyOfFullName(`${first ?? ""} ${last ?? ""}`);
    if (!key) continue;
    out.set(key, {
      name: `${first ?? ""} ${last ?? ""}`.trim(),
      key,
      url: col(r, "url"),
      email: col(r, "email address"),
      company: col(r, "company"),
      position: col(r, "position"),
    });
  }
  return out;
}

export function linkedinCsv(root: string, env: Record<string, string | undefined>): NetworkSource & { file: string; present: boolean } {
  const file = env.LINKEDIN_CONNECTIONS_CSV ?? path.join(root, "network", "Connections.csv");
  return {
    name: "LinkedIn connections export",
    file,
    present: existsSync(file),
    async contacts() {
      return existsSync(file) ? readConnections(readFileSync(file, "utf8")) : new Map();
    },
  };
}
