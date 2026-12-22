import { config } from 'dotenv';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

// Next.js reads .env.local automatically; Prisma CLI does not. Load the same
// ignored local environment file, with shell variables taking precedence.
config({ path: '.env.local' });
config({ path: '.env' });

const require = createRequire(import.meta.url);
const prismaCli = require.resolve('prisma/build/index.js');
const result = spawnSync(process.execPath, [prismaCli, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: process.env,
});

if (result.error) {
  console.error('Could not start Prisma CLI:', result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
