/* Phase 0 unit checks: JSON-LD escaping, production sample-data guard, rate-limit window,
   SESSION_SECRET enforcement, client IP identification. Pure functions only — no database,
   no HTTP, no dependence on .env.local (production behaviour is verified with synthetic env
   objects). Run: npx tsx scripts/checks-phase0.ts */
import { jsonLdHtml } from '../src/lib/jsonld';
import { usingSampleData } from '../src/lib/db-url';
import { clearRateLimit, clientIp, rateLimit } from '../src/lib/rate-limit';
import { resolveSessionSecret } from '../src/lib/session-secret';

type Result = { name: string; ok: boolean; detail: string };
const results: Result[] = [];
const check = (name: string, ok: boolean, detail = '') => results.push({ name, ok, detail });

async function main() {
  // --- JSON-LD XSS: "<" must never survive into the script tag ---
  const evil = { name: '</script><img src=x onerror=alert(1)>' };
  const html = jsonLdHtml(evil);
  check('jsonld: no raw </script> in output', !html.includes('</script>'), html);
  check('jsonld: no raw "<" in output', !html.includes('<'), html);
  try {
    const round = JSON.parse(html) as typeof evil;
    check('jsonld: output is valid JSON (round-trip)', round.name === evil.name, JSON.stringify(round));
  } catch (e) {
    check('jsonld: output is valid JSON (round-trip)', false, String(e));
  }
  check('jsonld: plain data unchanged', jsonLdHtml({ a: 1, b: 'x' }) === '{"a":1,"b":"x"}', jsonLdHtml({ a: 1, b: 'x' }));

  // --- Sample-data guard: production must never fall back to samples ---
  // process.env is typed read-only for NODE_ENV; this script needs to flip it.
  const env = process.env as Record<string, string | undefined>;
  const prevUrl = env.DATABASE_URL;
  const prevNode = env.NODE_ENV;
  let threw = false;
  try {
    env.NODE_ENV = 'production';
    delete env.DATABASE_URL;
    usingSampleData();
  } catch {
    threw = true;
  }
  check('db-url: production without DATABASE_URL throws', threw);
  env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
  let prodOk = false;
  try {
    prodOk = usingSampleData() === false;
  } catch {
    prodOk = false;
  }
  check('db-url: production with DATABASE_URL returns false', prodOk);
  delete env.DATABASE_URL;
  env.NODE_ENV = 'development';
  let devSamples = false;
  try {
    devSamples = usingSampleData() === true;
  } catch {
    devSamples = false;
  }
  check('db-url: development without DATABASE_URL uses samples', devSamples);

  // --- Rate limiter: fixed window blocks over-limit, resets after expiry ---
  const key = 'phase0-unit-check';
  clearRateLimit(key);
  const a = rateLimit(key, 2, 200);
  const b = rateLimit(key, 2, 200);
  const c = rateLimit(key, 2, 200);
  check('rate-limit: allows up to the limit', a.ok && b.ok);
  check('rate-limit: blocks the next call with retryAfter', !c.ok && c.retryAfter >= 1, `retryAfter=${c.retryAfter}`);
  await new Promise((r) => setTimeout(r, 250));
  const d = rateLimit(key, 2, 200);
  check('rate-limit: window resets after expiry', d.ok);
  clearRateLimit(key);

  // --- SESSION_SECRET: production has no fallback, development does ---
  // Verified with explicit env objects so the production path is tested
  // separately from the real environment / .env.local.
  let prodMissing = false;
  try { resolveSessionSecret({ NODE_ENV: 'production' }); } catch (e) { prodMissing = /SESSION_SECRET/.test(String(e)); }
  check('session-secret: production without SESSION_SECRET throws a config error', prodMissing);
  let prodShort = false;
  try { resolveSessionSecret({ NODE_ENV: 'production', SESSION_SECRET: 'too-short' }); } catch (e) { prodShort = /SESSION_SECRET/.test(String(e)); }
  check('session-secret: production with short SESSION_SECRET throws a config error', prodShort);
  const validSecret = 'x'.repeat(43);
  let prodOkSecret = false;
  try { prodOkSecret = resolveSessionSecret({ NODE_ENV: 'production', SESSION_SECRET: validSecret }) === validSecret; } catch { prodOkSecret = false; }
  check('session-secret: production with valid SESSION_SECRET uses it unchanged', prodOkSecret);
  let devDerived: string | null = null;
  try { devDerived = resolveSessionSecret({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://user:pass@localhost:5432/db' }); } catch { devDerived = null; }
  check(
    'session-secret: development without SESSION_SECRET derives a stable 64-hex key',
    devDerived !== null && /^[0-9a-f]{64}$/.test(devDerived) && devDerived === resolveSessionSecret({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://user:pass@localhost:5432/db' }),
    `derived=${devDerived === null ? 'null' : `${devDerived.length}-chars`}`,
  );
  let devOkSecret = false;
  try { devOkSecret = resolveSessionSecret({ NODE_ENV: 'development', SESSION_SECRET: validSecret, DATABASE_URL: 'postgresql://x' }) === validSecret; } catch { devOkSecret = false; }
  check('session-secret: development with valid SESSION_SECRET uses it unchanged', devOkSecret);
  let devNoFallback = false;
  try { resolveSessionSecret({ NODE_ENV: 'development' }); } catch { devNoFallback = true; }
  check('session-secret: development without SESSION_SECRET and DATABASE_URL throws', devNoFallback);

  // --- Client identification: X-Forwarded-For first hop, then X-Real-IP, then local ---
  const ip1 = clientIp(new Request('http://localhost/', { headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } }));
  check('client-ip: first X-Forwarded-For hop is used', ip1 === '203.0.113.7', ip1);
  const ip2 = clientIp(new Request('http://localhost/', { headers: { 'x-real-ip': '198.51.100.4' } }));
  check('client-ip: falls back to X-Real-IP when no X-Forwarded-For', ip2 === '198.51.100.4', ip2);
  const ip3 = clientIp(new Request('http://localhost/'));
  check('client-ip: falls back to the local marker when no headers', ip3 === 'local', ip3);

  // Restore env (this process exits anyway, but keep it honest).
  if (prevUrl === undefined) delete env.DATABASE_URL;
  else env.DATABASE_URL = prevUrl;
  if (prevNode === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = prevNode;

  console.log(JSON.stringify(results));
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
