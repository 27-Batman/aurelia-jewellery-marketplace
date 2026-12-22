import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { categories, collections, products, shops } from '../src/lib/data';
import { hashPassword } from '../src/lib/password';

config({ path: '.env.local' });
config({ path: '.env' });

const db = new PrismaClient();
// Phase 3: legacy rating columns are seeded as 0 — public surfaces read genuine
// Review aggregates only, so fake numbers must never enter the database again.
const shopData = (s: (typeof shops)[number]) => ({
  hours: s.hours, rating: 0, reviewCount: 0, since: s.since, categorySlugs: s.categories,
  collections: s.collections, policies: s.policies, sampleReviews: s.reviews,
});
const productData = (p: (typeof products)[number], i: number) => ({
  compareAt: p.compareAt ?? null, badge: p.badge ?? null, rating: 0, reviewCount: 0, popularity: p.popularity, sortOrder: i,
});

async function main() {
  for (const s of shops) {
    const owner = await db.user.upsert({
      where: { email: s.email }, update: {},
      create: { email: s.email, name: s.name + ' owner', role: 'VENDOR' },
    });
    await db.shop.upsert({
      where: { slug: s.slug }, update: shopData(s),
      create: {
        slug: s.slug, name: s.name, tagline: s.tagline, about: s.about, address: s.address, city: s.city,
        district: s.district, phone: s.phone, email: s.email, coverUrl: s.cover,
        status: 'APPROVED', verified: s.verified, ownerId: owner.id, ...shopData(s),
      },
    });
  }
  for (const [i, c] of categories.entries()) {
    const d = { image: c.image, blurb: c.blurb, sortOrder: i };
    await db.category.upsert({ where: { slug: c.slug }, update: d, create: { slug: c.slug, name: c.name, ...d } });
  }
  for (const [i, p] of products.entries()) {
    const shop = await db.shop.findUniqueOrThrow({ where: { slug: p.shop } });
    const category = await db.category.findUniqueOrThrow({ where: { slug: p.category } });
    await db.product.upsert({
      where: { slug: p.slug }, update: productData(p, i),
      create: {
        ...productData(p, i),
        slug: p.slug, name: p.name, description: p.description, price: p.price, material: p.material,
        purity: p.purity, weightGrams: p.weight, stone: p.stone, sizes: p.sizes, stock: p.stock,
        collection: p.collection, images: p.images, shopId: shop.id, categoryId: category.id,
      },
    });
  }
  for (const [i, c] of collections.entries()) {
    const d = { name: c.name, blurb: c.blurb, image: c.image, sortOrder: i };
    await db.collection.upsert({ where: { slug: c.slug }, update: {}, create: { slug: c.slug, ...d } });
  }
  // Super admin login (created once; the password is only set when the account is new).
  const email = process.env.SUPER_ADMIN_EMAIL?.toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (email && password) {
    const admin = await db.user.findUnique({ where: { email } });
    if (!admin) await db.user.create({ data: { email, name: 'Super Admin', role: 'ADMIN', passwordHash: hashPassword(password) } });
    else await db.user.update({ where: { email }, data: { role: 'ADMIN', ...(admin.passwordHash ? {} : { passwordHash: hashPassword(password) }) } });
    console.log('Super admin ready:', email);
  } else console.log('Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD to create the super admin.');
  console.log(`Seeded ${shops.length} shops, ${categories.length} categories, ${products.length} products`);
}

main().finally(() => db.$disconnect());
