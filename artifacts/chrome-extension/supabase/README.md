# Supabase resources

Database migrations and Edge Functions used by the Universal Vault Chrome extension.

```text
supabase/
├── migrations/
│   └── 0001_submission_queue.sql        # submission_queue table + INSERT trigger
└── functions/
    ├── parse-document/                  # LLM-backed document → vault parser
    └── dispatch-submission-queue/       # Forwards queue rows to the Node worker
```

## Submission queue

End-to-end flow:

```
Chrome extension
   │
   │  insert into submission_queue (user_id, target_url, domain_type)
   ▼
public.submission_queue   ──pg trigger──►  Edge Function: dispatch-submission-queue
                                                  │
                                                  │  POST /api/mass-submit
                                                  │  Authorization: Bearer WORKER_TOKEN
                                                  ▼
                                          Node.js worker (artifacts/api-server)
                                          → Puppeteer fills + submits the form
```

### 1. Apply the migration

Easiest path: paste `migrations/0001_submission_queue.sql` into the Supabase SQL editor. With the Supabase CLI it's `supabase db push` from this directory.

Before applying, edit the trigger block at the bottom of the SQL file and substitute two placeholders:

- `<YOUR_PROJECT_REF>` — your Supabase project ref (Settings → API → "Project URL" subdomain).
- `<YOUR_WEBHOOK_SECRET>` — a long random string. The same value must be set as `SUBMISSION_WEBHOOK_SECRET` on the Edge Function (step 2). Without it, anyone with the project's public anon key could invoke the function directly and proxy through to the worker.

If you'd rather skip the SQL trigger and configure this from the dashboard (recommended — fewer chances to misconfigure), delete the trigger block entirely and add an equivalent webhook in **Database → Webhooks**:

- Table: `submission_queue`, Events: `Insert`
- Type: `Supabase Edge Functions`, Function: `dispatch-submission-queue`
- HTTP Headers: add `x-webhook-secret: <YOUR_WEBHOOK_SECRET>`

### 2. Deploy the Edge Function

```bash
supabase functions deploy dispatch-submission-queue
```

Then set the secrets it needs (Project Settings → Edge Functions → Secrets):

| Secret                       | Required | What it is                                                                                                                                                               |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WORKER_URL`                 | yes      | Base URL of the Node.js worker, e.g. `https://api.example.com`                                                                                                           |
| `WORKER_TOKEN`               | yes      | Shared secret; must equal `MASS_SUBMIT_TOKEN` on the Node.js worker                                                                                                      |
| `SUBMISSION_WEBHOOK_SECRET`  | yes      | Long random string; the trigger / Database Webhook must send the same value as the `x-webhook-secret` header. Stops anyone with the public anon key from invoking us. |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are auto-injected by Supabase — leave them alone.

Keep JWT verification **on** (the default). The trigger sends the project's anon key as `Authorization`, which satisfies the gate; without it, anyone who learns the function URL could enqueue work.

### 3. Configure the Node.js worker

Set `MASS_SUBMIT_TOKEN` on the worker to the same value as `WORKER_TOKEN`. The worker's `/api/mass-submit` endpoint will then accept calls from the Edge Function.

### 4. Smoke test

```sql
insert into public.submission_queue (user_id, target_url, domain_type)
values (auth.uid(), 'https://example.com', 'Job');
```

Within ~2 s the row's `status` should flip `pending → processing` and the `logs` JSONB array should grow with `Dispatched to worker` and `Worker accepted job <id>` entries.

## Open follow-up: vault payload delivery

The current `dispatch-submission-queue` forwards only `{ vaultId: user_id, urls: [target_url], meta: { queue_id, domain_type } }` — the literal contract the queue spec requested. The Node worker therefore has no vault data to fill the form with yet.

To close that gap, either:

- Have the worker fetch `public.user_vaults` itself using the service-role key (the vault is encrypted client-side, so the worker also needs a way to obtain the per-user passphrase — out of scope here), **or**
- Extend the Edge Function to read `public.user_vaults` for `user_id` and forward `vault: <decrypted JSON>` alongside the URL. This requires moving vault encryption server-side, which is a bigger product change.

Until that's wired, queued submissions will run successfully but `filledFields` will be `0`.

## parse-document

Unchanged; documented in the function file's header.
