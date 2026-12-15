import { test } from "node:test";
import assert from "node:assert/strict";
import { readConnections } from "../src/network/linkedin-csv.ts";

test("reads the older export (with notes preamble, email, company, position)", () => {
  const csv = `Notes:\n"When exporting your connection data, you may notice that some of the email addresses are missing."\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nSam,Rivera,https://www.linkedin.com/in/samrivera,sam@example.com,"Acme, Inc.",CEO,01 Mar 2024\n`;
  const c = readConnections(csv);
  assert.equal(c.size, 1);
  const sam = c.get("sam|rivera")!;
  assert.equal(sam.company, "Acme, Inc.");
  assert.equal(sam.email, "sam@example.com");
});

test("reads the Dec 2026 export (name, link and date only)", () => {
  const csv = `﻿First Name,Last Name,URL,Connected On\r\nJane,Park,https://www.linkedin.com/in/janepark,05 Jan 2025\r\n`;
  const c = readConnections(csv);
  assert.equal(c.get("jane|park")?.url, "https://www.linkedin.com/in/janepark");
  assert.equal(c.get("jane|park")?.company, undefined);
});

test("a file that isn't a connections export gives no one", () => {
  assert.equal(readConnections("hello,world\n1,2\n").size, 0);
});
