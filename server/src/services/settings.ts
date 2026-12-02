import type { DB } from "../db.js";

export interface Settings {
  roundingMinutes: number;
  billingTypeOptions: string[];
  projectOptions: string[];
  /** How Claude should post worklogs to Notion; sent as part of the MCP server instructions. */
  postingInstructions: string;
}

/**
 * Generic posting flow. Edit it in Settings to name your own worklog database
 * and its properties.
 */
export const DEFAULT_POSTING_INSTRUCTIONS = `Posting worklogs to Notion:
1. Call aggregate with from/to and unposted_only: true. Each item is one worklog: one ticket on one day (split further by billing type).
2. Find the user's worklog database in Notion (ask the user if it is not clear) and match the fields below to its properties.
3. For each item, check for an existing worklog for the same ticket page (ticket.notion_page_id) and date. If the ticket has no notion_page_id, skip the item and tell the user. If there is no worklog, create one:
   - Title: ticket title
   - Date: item date
   - Hours: item hours (already rounded up)
   - Ticket (relation): ticket.notion_page_id
   - Billing type: item billing_type
   - Project: item project
   - Page body: item notes, if any
4. Call mark_posted with the item's entry_ids and the worklog page URL.`;

const KEYS = {
  roundingMinutes: "rounding_minutes",
  billingTypeOptions: "billing_type_options",
  projectOptions: "project_options",
  postingInstructions: "posting_instructions",
} as const satisfies Record<keyof Settings, string>;

const DEFAULTS: Settings = {
  roundingMinutes: 15,
  billingTypeOptions: [],
  projectOptions: [],
  postingInstructions: DEFAULT_POSTING_INSTRUCTIONS,
};

export function getSettings(db: DB): Settings {
  const rows = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const raw = new Map(rows.map((r) => [r.key, r.value]));
  const read = <K extends keyof Settings>(k: K): Settings[K] => {
    const v = raw.get(KEYS[k]);
    if (v === undefined) return DEFAULTS[k];
    try {
      return JSON.parse(v) as Settings[K];
    } catch {
      return DEFAULTS[k];
    }
  };
  return {
    roundingMinutes: read("roundingMinutes"),
    billingTypeOptions: read("billingTypeOptions"),
    projectOptions: read("projectOptions"),
    postingInstructions: read("postingInstructions").trim() || DEFAULT_POSTING_INSTRUCTIONS,
  };
}

export function updateSettings(db: DB, patch: Partial<Settings>): Settings {
  const upsert = db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  db.transaction(() => {
    for (const k of Object.keys(KEYS) as (keyof Settings)[]) {
      if (patch[k] !== undefined) upsert.run(KEYS[k], JSON.stringify(patch[k]));
    }
  })();
  return getSettings(db);
}
