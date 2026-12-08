import fs from "node:fs";

const input = "wrangler.jsonc";
const output = process.env.WRANGLER_OUTPUT || "wrangler.deploy.jsonc";
const databaseId = process.env.CLOUDFLARE_D1_DATABASE_ID || "00000000-0000-4000-8000-000000000000";

if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(databaseId)) {
  throw new Error("CLOUDFLARE_D1_DATABASE_ID must be a valid UUID.");
}

const source = fs.readFileSync(input, "utf8");
if (!source.includes("REPLACE_WITH_CLOUDFLARE_D1_DATABASE_ID")) {
  throw new Error("D1 database ID placeholder was not found in wrangler.jsonc.");
}

fs.writeFileSync(
  output,
  source.replace("REPLACE_WITH_CLOUDFLARE_D1_DATABASE_ID", databaseId),
  "utf8"
);
console.log("Prepared " + output + " with a valid D1 database ID.");
