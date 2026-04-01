#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  const args = process.argv.slice(2);
  const apiBase = process.env.API_BASE || "http://localhost:3000";

  const nIndex = args.indexOf("--n");
  const count = nIndex >= 0 ? Number(args[nIndex + 1]) : null;

  const filePath = path.join(__dirname, "seed_urls.json");
  const fileData = JSON.parse(fs.readFileSync(filePath, "utf8"));

  let urls = fileData.urls;

  // Для демонстрации можно искусственно увеличить число URL.
  if (count && Number.isFinite(count) && count > 0) {
    const expanded = [];
    for (let index = 0; index < count; index++) {
      expanded.push(urls[index % urls.length]);
    }
    urls = expanded;
  }

  const body = {
    urls,
    timeout_ms: 8000,
    respect_robots: false,
    max_bytes: 2000000,
  };

  const response = await fetch(`${apiBase}/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    console.error("Request failed:", response.status, await response.text());
    process.exit(1);
  }

  const json = await response.json();
  console.log("Created job:");
  console.log(JSON.stringify(json, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
