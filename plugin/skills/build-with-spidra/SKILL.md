---
name: build-with-spidra
description: "How to write code that calls Spidra (scripts, apps, pipelines, integrations) with the Node or Python SDK or the REST API, with the right method for the job, the key from the environment, cost control and error handling. Use it whenever the user asks for code, a script, an app or an integration that uses Spidra, or asks how to call a Spidra feature from their own code."
---

# Building with Spidra

The user wants Spidra inside their own code. Write it against the SDKs: they wait for jobs, retry what's safe to retry and raise typed errors, so the code stays short. Use plain HTTP only when the user's language has no SDK or they ask for it.

## Rules that always apply

- The API key comes from the environment (`SPIDRA_API_KEY`), never a string in the code. Keys are on the API keys page at https://app.spidra.io.
- Don't guess a method or parameter. If it isn't below, read https://docs.spidra.io/llms.txt and the page it points to, then write the code.
- Every call spends credits (1 per page, more with AI extraction). In loops, start with a small limit, and don't scrape the same URL twice.
- Pick the narrowest call: several URLs go in one batch, not one scrape each; a well-known site's common job usually has a template.

## Which call for which job

| Job | Node | Python |
| --- | --- | --- |
| Read one to three pages | `scrape()` | `scrape()` |
| Many known URLs | `batchScrape()` | `batch_scrape()` |
| Find pages first | `search()` | `search()` |
| All of a site's URLs | `map()` | `map()` |
| Pages of one kind across a site | `crawl()` | `crawl()` |
| PDF, Word, Excel, PowerPoint | `parse()` | `parse()` |
| Common jobs on popular sites | `runTemplate(slug, { inputs })` | `run_template(slug, inputs)` |
| Be told when a page changes | `createMonitor()` | `create_monitor()` |

To find a template's slug and inputs: `listTemplates()` and `getTemplate(slug)` (`list_templates()`, `get_template(slug)`).

## Node (`npm install spidra`)

```typescript
import { SpidraClient, SpidraInsufficientCreditsError, SpidraJobError } from "spidra";
import { z } from "zod";

const spidra = new SpidraClient({ apiKey: process.env.SPIDRA_API_KEY! });

// One page, as fields. A Zod schema (or JSON Schema) fixes the shape.
const Product = z.object({ name: z.string(), price: z.number().nullable() });
const page = await spidra.scrape({
  urls: [{ url: "https://example.com/product" }],
  prompt: "The product's name and price",
  schema: Product,
});
console.log(page.content); // typed from the schema

// Many pages in one job
const batch = await spidra.batchScrape({ urls: ["https://example.com/a", "https://example.com/b"] });
console.log(batch.status, batch.items.length);

// Search, then read what it found
const found = await spidra.search({ query: "best espresso machines 2026", limit: 5 });

// A template
const run = await spidra.runTemplate("google-maps-leads", {
  inputs: { query: "dentist", areas: ["Ikeja, Lagos"] },
});
console.log(run.rowCount, run.rows?.[0]);

// Errors worth handling
try {
  await spidra.scrape({ urls: [{ url: "https://example.com" }] });
} catch (err) {
  if (err instanceof SpidraInsufficientCreditsError) console.error("Out of credits");
  else if (err instanceof SpidraJobError) console.error(`Job ${err.jobId} failed: ${err.message}`);
  else throw err;
}
```

## Python (`pip install spidra`)

```python
import os
from spidra import Spidra, SpidraForbiddenError, SpidraJobFailedError

spidra = Spidra(api_key=os.environ["SPIDRA_API_KEY"])

page = spidra.scrape(
    "https://example.com/product",
    prompt="The product's name and price",
    output="json",
)
print(page.content)

batch = spidra.batch_scrape(["https://example.com/a", "https://example.com/b"])
found = spidra.search("best espresso machines 2026", limit=5)
run = spidra.run_template("google-maps-leads", {"query": "dentist", "areas": ["Ikeja, Lagos"]})

try:
    spidra.scrape("https://example.com")
except SpidraForbiddenError:
    print("Out of credits")
except SpidraJobFailedError as err:
    print(f"Job {err.job_id} failed: {err}")
```

In async code (FastAPI, asyncio, notebooks), use `AsyncSpidra` and `await` the same methods. Python methods take snake_case arguments.

## Long jobs

`scrape()`, `search()`, `batchScrape()` and `runTemplate()` wait for you; quick jobs come back in one call. For a long crawl or a big batch inside a web request, don't block: start it (`startCrawl()`, `startBatchScrape()`, or `start_crawl()`, `start_batch_scrape()`), keep the id and check it later (`getBatchScrape()`, `getCrawl()`). A crawl can also push its pages to a `webhookUrl`; verify each delivery with `verifySpidraWebhook()` (`verify_webhook()` in Python).

## Without an SDK

Base URL `https://api.spidra.io/api`, header `Authorization: Bearer <key>`. `POST /scrape`, `/batch/scrape`, `/search` and `/crawl` answer `202` with a job id; poll `GET /scrape/{jobId}` (and the matching path for the others) until `status` is `completed` or `failed`. `POST /scrape`, `/search` and `/batch/scrape` take `"wait": true` to return a quick job's result in the same call. A `403` usually means the account is out of credits; a failed page costs nothing.
