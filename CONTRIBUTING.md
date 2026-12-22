# Contributing to Aurelia Jewellery Marketplace

Thanks for your interest in contributing! This project is released under the
[MIT License](LICENSE).

## Getting started

```bash
npm install
cp .env.example .env.local   # fill in DATABASE_URL and secrets
npm run db:generate          # generate the Prisma client
npm run dev                  # local server on :3100
```

## Before you open a PR

Run the full check suite — CI-equivalent, all must pass:

```bash
npx tsc --noEmit             # types clean
npm run db:validate          # schema valid
npm run checks:phase0        # 19 checks
npm run checks:phase2        # 99 checks
npm run checks:phase3        # 108 checks
npm run checks:subscriptions # 121 checks
npm run build                # production build
```

`npm run checks:subscriptions:live` is gated: it reports every scenario
`PENDING` (exit 0) until the migration artifact is applied — it never applies
anything itself.

## Ground rules

- **Never commit secrets.** `.env` / `.env.local` are gitignored; only
  `.env.example` placeholders go in the repo. Reference env vars by name in
  code, never by value.
- **No `prisma migrate` / `db push` for the subscription or SEO phases.** The
  review-only artifacts in `docs/migrations/` are executed only with separate
  explicit approval.
- **Never delete vendor data** as part of subscription logic — restrictions
  are write-time only; existing rows, URLs and media are always preserved.
- **No hardcoded payment providers** and no activation from browser
  callbacks — activation flows only through verified payment rows.
- **Super Admin stays independent of vendor entitlements** (role gate first).

## Pull requests

- Keep PRs small and focused; explain the *why* in the description.
- Update docs alongside code: `docs/SUBSCRIPTION_LIFECYCLE.md` and the
  relevant report/change log when behaviour changes.
- Add or extend checks in `scripts/checks-*.ts` for anything behavioural.
- Short, human-sounding commit messages, please.
