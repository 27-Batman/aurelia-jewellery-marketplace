/**
 * Guard for the built-in sample-data fallback in `queries.ts`.
 *
 * Without a database the app can serve its hard-coded sample catalogue in
 * development. In production that would silently present fake data as real, so
 * we fail loudly instead.
 */
export function usingSampleData(): boolean {
  if (process.env.DATABASE_URL) return false;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL is not configured. Refusing to serve sample data in production.');
  }
  return true;
}
