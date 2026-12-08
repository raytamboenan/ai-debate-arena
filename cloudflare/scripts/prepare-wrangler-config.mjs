import fs from "node:fs";

const input = "wrangler.jsonc";
const output = process.env.WRANGLER_OUTPUT || "wrangler.deploy.jsonc";
const source = fs.readFileSync(input, "utf8");
const placeholder = "REPLACE_WITH_CLOUDFLARE_D1_DATABASE_ID";
const configuredMatch = source.match(/"database_id"\s*:\s*"([^"]+)"/);
if (!configuredMatch) throw new Error("D1 database_id was not found in wrangler.jsonc.");

const databaseId = process.env.CLOUDFLARE_D1_DATABASE_ID ||
  (configuredMatch[1] !== placeholder ? configuredMatch[1] : "00000000-0000-4000-8000-000000000000");

if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(databaseId)) {
  throw new Error("CLOUDFLARE_D1_DATABASE_ID must be a valid UUID.");
}

fs.writeFileSync(
  output,
  source.replace(/("database_id"\s*:\s*")[^"]+(")/, "$1" + databaseId + "$2"),
  "utf8"
);
console.log("Prepared " + output + " with the configured D1 database ID.");
