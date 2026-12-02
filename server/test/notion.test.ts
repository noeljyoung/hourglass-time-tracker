import { describe, expect, it } from "vitest";
import { parseNotionPageId } from "../src/notion.js";

const ID = "0123456789abcdef0123456789abcdef";
const DASHED = "01234567-89ab-cdef-0123-456789abcdef";

describe("parseNotionPageId", () => {
  it.each([
    [`https://www.notion.so/acme/Sweep-slow-queries-${ID}`],
    [`https://www.notion.so/acme/Sweep-slow-queries-${ID}?pvs=4`],
    [`https://www.notion.so/${ID}`],
    [`https://notion.so/acme/${DASHED}`],
    [`https://www.notion.so/acme/abcdef0123456789abcdef0123456789?v=1&p=${ID}&pm=s`],
    [`https://acme.notion.site/Page-${ID.toUpperCase()}`],
    [`https://app.notion.com/p/Sweep-slow-queries-${ID}?v=1&source=copy_link`],
    [ID],
    [DASHED],
  ])("parses %s", (input) => {
    expect(parseNotionPageId(input)).toBe(DASHED);
  });

  it.each([
    ["https://example.com/page-0123456789abcdef0123456789abcdef"],
    ["https://www.notion.so/acme/No-id-here"],
    ["not a url"],
    [""],
  ])("rejects %s", (input) => {
    expect(parseNotionPageId(input)).toBeNull();
  });
});
