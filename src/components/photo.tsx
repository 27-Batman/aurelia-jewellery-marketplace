'use client';
import Image, { type ImageLoader } from 'next/image';
import clsx from 'clsx';

// Unsplash resizes on its own CDN, so request exactly the width the browser needs instead of the full image.
const loader: ImageLoader = ({ src, width, quality }) => {
  if (!src.includes('images.unsplash.com')) return src;
  const u = new URL(src);
  u.searchParams.set('w', String(width));
  u.searchParams.set('q', String(quality ?? 70));
  u.searchParams.set('auto', 'format');
  return u.toString();
};

export function Photo({
  src, alt, className, priority, sizes = '(max-width:768px) 100vw, 50vw',
}: { src?: string | null; alt: string; className?: string; priority?: boolean; sizes?: string }) {
  // Shops and products without an image (e.g. newly registered shops) get a neutral placeholder instead of an empty src.
  if (!src) return <div role="img" aria-label={alt} className={clsx('absolute inset-0 bg-bone', className)} />;
  return (
    <Image
      src={src} alt={alt} fill sizes={sizes} priority={priority} loader={loader} quality={70}
      className={clsx('object-cover', className)}
    />
  );
}
