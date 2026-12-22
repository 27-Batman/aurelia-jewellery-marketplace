# Aurelia Marketplace database setup

## Architecture

Aurelia uses Prisma ORM with a provider-neutral PostgreSQL schema in `prisma/schema.prisma`. Supabase is one supported PostgreSQL host; the application does not require Supabase JS or a project-specific Supabase URL/key. Each client should use a separate database and credentials.

The checked-in initial schema is versioned under `prisma/migrations/`. Prisma migrations manage schema changes; `prisma/seed.ts` is separate and adds the optional demo catalogue and initial administrator.

## Configure a database

1. Create a PostgreSQL database with your provider. For Supabase, create a project and copy its PostgreSQL connection URI from the dashboard's **Connect** panel.
2. Copy `.env.example` to `.env.local` and set `DATABASE_URL` to the connection URI. Prisma CLI and the seed script load `.env.local` and `.env`; shell-provided environment variables take precedence.
3. Set `SUPER_ADMIN_EMAIL` and a strong `SUPER_ADMIN_PASSWORD` before seeding. Keep `.env` and `.env.local` private; both are gitignored. Never commit database credentials or passwords.
4. If the deployed app cannot reach Supabase's direct IPv6 endpoint, either put that project's pooler URI in `DATABASE_URL`, or keep the direct URI in `DATABASE_URL` and set `SUPABASE_POOLER_HOST` to the exact pooler host from that project's dashboard. `SUPABASE_POOLER_PORT` defaults to `6543`. The app does not guess a region or project. Set `SUPABASE_DIRECT=1` to disable the optional rewrite.

Use the full provider-generated URI, including any required SSL/query parameters. URL-encode special characters in the password. `DATABASE_URL` is used as-is by Prisma CLI and seeding; only the application client applies the explicitly configured optional pooler host.

## Fresh database initialization

From the project directory, after configuring the environment:

```sh
npm install
npm run db:validate
npm run db:generate
npm run db:migrate:status
npm run db:migrate:deploy
npm run db:seed
```

`db:migrate:deploy` applies checked-in migrations without resetting the database. Do not use reset or force-reset commands against a client database. The first migration creates the schema objects; later releases add new migration directories.

For local schema development, edit `prisma/schema.prisma`, then create and apply a migration with:

```sh
npm run db:migrate:dev -- --name describe_the_change
```

Review the generated SQL under `prisma/migrations/` before committing it. `migrate dev` may require a separate shadow database; configure one only if your PostgreSQL provider requires it. For production/client deployments, use `npm run db:migrate:deploy`, not `migrate dev`.

## Demo data and administrator

`npm run db:seed` runs the existing idempotent seed script. It upserts 6 sample shops and their owner records, 12 categories, 30 products, and 4 collections. It creates/promotes the `SUPER_ADMIN_EMAIL` account and hashes the configured password with the existing password hashing function. On a fresh database, it also creates the admin account.

The sample vendor owner records are catalogue/demo identities and do not receive passwords from this seed. Set up real vendor credentials through the normal application/admin flows. Seeding is separate from applying migrations and should be run only when the owner wants the demo catalogue.

## Backup and restore

Schema migrations do not back up or transfer row data. Before moving a populated PostgreSQL database, take and verify a backup first. Keep connection URLs in environment variables; do not put passwords directly in commands or check them into source control.

With `DATABASE_URL` set in the current shell, a custom-format backup can be created with:

```sh
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-acl --file aurelia-backup.dump
```

For a restore, configure `DATABASE_URL` to the intended target and restore into a deliberately prepared database. The command below does not use `--clean`; it will not drop existing objects, and it may fail if names already exist:

```sh
pg_restore --dbname="$DATABASE_URL" --no-owner --no-acl aurelia-backup.dump
```

For a populated database, inspect the dump, schema, extensions, roles, and existing records before restoring. Do not restore into a non-empty target blindly. Compare table counts and relationships before and after. Keep backups encrypted and access-controlled because they can contain personal data and password hashes.

## Moving to another PostgreSQL provider / client handover

For each buyer, create an independent PostgreSQL database and credentials, then:

1. Provide the buyer a clean application deployment and this setup guide; do not transfer the seller's `.env*` files or credentials.
2. Set that buyer's `DATABASE_URL`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`, and `SESSION_SECRET` in their private deployment environment.
3. Run `npm run db:validate`, `npm run db:generate`, and `npm run db:migrate:deploy` against their database.
4. If they want demonstration content, run `npm run db:seed`. Otherwise, leave the schema empty and add the client's own catalogue through the admin panel.
5. Deploy the same application code with the client's independent environment variables. No Supabase project reference is embedded in the application.

To transfer existing customer/business data between providers, use a separately approved backup/restore plan. Changing `DATABASE_URL` alone does not move data. Preserve database IDs and validate row counts, foreign keys, authentication, and order history after any data transfer.

## Production notes

- Store production URLs, passwords, and session secrets only in the hosting provider's secret environment settings.
- Use TLS/SSL settings supplied by the database provider and use a least-privilege database role where the provider supports it.
- Apply committed migrations during a controlled release, and take a backup before schema changes on populated databases.
- Rotate database and administrator credentials if they are exposed. Never use demo passwords in production.
