// Notifiers that need no account: a daily file (markdown + JSON for your own code) and the Actions run summary.
// Slack (a webhook, no buttons) when SLACK_WEBHOOK_URL is set.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Config, Notifier, RunSummary } from "../types.ts";
import { alertTitle, summaryMarkdown } from "./render.ts";
import { safe } from "../format.ts";

export function dailyFile(): Notifier {
  return {
    name: "daily file",
    async send(s: RunSummary, cfg: Config) {
      const dir = path.join(cfg.root, "out");
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `${s.date}.md`), summaryMarkdown(s, cfg.dryRun));
      // JSON for anyone wiring this into their own system. Article text is dropped.
      const lean = { ...s, alerts: s.alerts.map((a) => ({ ...a, round: { ...a.round, sources: a.round.sources.map(({ text, ...src }) => src) } })) };
      writeFileSync(path.join(dir, `${s.date}.json`), JSON.stringify(lean, null, 2));
      if (cfg.env.GITHUB_STEP_SUMMARY) appendFileSync(cfg.env.GITHUB_STEP_SUMMARY, summaryMarkdown(s, cfg.dryRun) + "\n");
    },
  };
}

export function slackWebhook(): Notifier {
  return {
    name: "Slack",
    async send(s: RunSummary, cfg: Config) {
      if (!s.alerts.length) return;
      const lines = s.alerts.map((a) => `• ${safe(alertTitle(a))}`);
      const where = cfg.env.GITHUB_REPOSITORY ? `\n<https://github.com/${cfg.env.GITHUB_REPOSITORY}/issues?q=is%3Aopen+label%3Araise-radar|Answer yes/no on GitHub>` : "";
      await fetch(cfg.env.SLACK_WEBHOOK_URL!, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `*raise-radar: ${s.alerts.length} round${s.alerts.length > 1 ? "s" : ""} worth acting on*\n${lines.join("\n")}${where}` }),
      });
    },
  };
}
