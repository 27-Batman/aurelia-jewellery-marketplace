import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { verifyPassword } from '../src/lib/password';

config({ path: '.env.local' });
config({ path: '.env' });

const db = new PrismaClient();

async function main() {
  const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!email || !password) throw new Error('SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD must be configured locally.');

  const [users, vendors, shops, categories, products, collections, orders, admin] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { role: 'VENDOR' } }),
    db.shop.count(),
    db.category.count(),
    db.product.count(),
    db.collection.count(),
    db.order.count(),
    db.user.findUnique({ where: { email } }),
  ]);
  const shopRows = await db.shop.findMany({ select: { owner: { select: { role: true } } } });
  const [productRows, shopIds, categoryIds] = await Promise.all([
    db.product.findMany({ select: { shopId: true, categoryId: true } }),
    db.shop.findMany({ select: { id: true } }),
    db.category.findMany({ select: { id: true } }),
  ]);
  const knownShopIds = new Set(shopIds.map((shop) => shop.id));
  const knownCategoryIds = new Set(categoryIds.map((category) => category.id));
  const adminPasswordValid = Boolean(admin?.role === 'ADMIN' && verifyPassword(password, admin.passwordHash));
  const vendorsOwnShops = shopRows.every((shop) => shop.owner.role === 'VENDOR');
  const productsHaveRelations = productRows.every((product) => knownShopIds.has(product.shopId) && knownCategoryIds.has(product.categoryId));
  const summary = {
    users,
    vendorUsers: vendors,
    shops,
    categories,
    products,
    collections,
    orders,
    administratorExists: admin?.role === 'ADMIN',
    administratorPasswordVerifies: adminPasswordValid,
    shopsHaveVendorOwners: vendorsOwnShops,
    productsHaveShopAndCategory: productsHaveRelations,
  };
  console.log(JSON.stringify(summary, null, 2));

  // Baseline history: the original seed was users 7 / vendorUsers 6 / shops 6.
  // On 2026-12-20 a real vendor registered through the app (avinash092@gmail.com
  // → "Gorkha Jewelers", application PENDING) — legitimate user data, so the
  // expected baseline legitimately moved to 8 / 7 / 7. Categories (12),
  // products (30), collections (4) and orders (0) are unchanged.
  if (shops !== 7 || categories !== 12 || products !== 30 || collections !== 4 || users !== 8 || vendors !== 7 || !adminPasswordValid || !vendorsOwnShops || !productsHaveRelations) {
    process.exitCode = 1;
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Database verification failed.');
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
