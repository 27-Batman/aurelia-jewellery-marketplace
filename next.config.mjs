/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { remotePatterns: [{ protocol: 'https', hostname: 'images.unsplash.com' }] },
  // pdf.js dynamically imports its worker (pdf.worker.mjs); bundling breaks that
  // resolution ("Cannot find module ... chunks/pdf.worker.mjs"). Loading it from
  // node_modules at runtime keeps the worker path intact.
  serverExternalPackages: ['pdfjs-dist'],
};

// Phase 2: allow images from the Supabase Storage public bucket, exactly the host
// from SUPABASE_STORAGE_URL (no wildcard). The pattern is only added when the env
// is present and well-formed, so builds without storage credentials still work and
// uploads fail safely at runtime with a configuration error instead.
try {
  const raw = (process.env.SUPABASE_STORAGE_URL ?? process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  if (raw) {
    const u = new URL(raw);
    const ok = (u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1') && (!u.pathname || u.pathname === '/');
    if (ok) {
      nextConfig.images.remotePatterns.push({ protocol: u.protocol.replace(':', ''), hostname: u.hostname });
    }
  }
} catch {
  // Invalid SUPABASE_STORAGE_URL: skip the pattern; storage config validation reports it.
}

export default nextConfig;
