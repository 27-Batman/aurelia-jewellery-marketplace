// Sample catalogue for the Aurelia marketplace.
// Photography is stock imagery from Unsplash used as placeholders; replace with each shop's own photos.

export const SITE = {
  name: 'Aurelia',
  tagline: 'Discover Jewellery Shops. Explore Their Collections. Find Your Perfect Jewellery.',
  url: process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100',
};

export const photo = (id: string, w = 900) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&q=75`;

const IMG = {
  necklaceWoman: '1600721391689-2564bb8055de',
  goldRingsBox: '1584302179602-e4c3d3fd629d',
  stoneRings: '1608042314453-ae338d80c427',
  stackedGold: '1543294001-f7cd5d7fb516',
  haloDark: '1605100804763-247f67b3557e',
  spinelRing: '1603561591411-07134e71a2a9',
  pendantNecklace: '1599643478518-a784e5dc4c8f',
  womanNecklace: '1620656798579-1984d9e87df7',
  sapphireEarrings: '1535632066927-ab7c9ab60908',
  goldHoops: '1617038220319-276d3cfab638',
  heartEarrings: '1630019852942-f89202989a59',
  goldChainBracelet: '1602173574767-37ac01994b2a',
  roseBracelet: '1611591437281-460bfbe1220a',
  diamondBracelet: '1573408301185-9146fe634ad0',
  diamondPendant: '1598560917505-59a3ad559071',
  heartPendant: '1588444837495-c6cfeb53f32d',
  hangingPendants: '1506630448388-4e683c67ddb0',
  pearlNecklace: '1515562141207-7a88fb7ce338',
  handsBracelet: '1596944924616-7b38e7cfac36',
};
export const HERO_IMAGE = photo(IMG.necklaceWoman, 2000);
export const PARTNER_IMAGE = photo(IMG.goldRingsBox, 1400);

export type Category = { slug: string; name: string; image: string; blurb: string };
export type Review = { name: string; rating: number; text: string; date: string };
export type Shop = {
  slug: string;
  name: string;
  tagline: string;
  city: string;
  district: string;
  address: string;
  phone: string;
  email: string;
  hours: string[];
  about: string;
  /** Genuine review aggregate; null until real reviews exist (Phase 3: never seeded). */
  rating: number | null;
  reviewCount: number | null;
  since: number;
  verified: boolean;
  cover: string;
  categories: string[];
  collections: string[];
  policies: string[];
  reviews: Review[];
  productCount?: number;
};
export type Product = {
  slug: string;
  name: string;
  category: string;
  categoryName?: string;
  shop: string;
  shopName?: string;
  shopCity?: string;
  price: number;
  compareAt?: number;
  material: 'Gold' | 'Rose Gold' | 'Silver' | 'Platinum' | 'Pearl';
  purity: string;
  weight: number; // grams
  stone: string;
  sizes: string[];
  stock: number;
  badge?: string;
  collection: string;
  images: string[];
  description: string;
  /** Genuine review aggregate; null until real reviews exist (Phase 3: never seeded). */
  rating: number | null;
  reviewCount: number | null;
  popularity: number;
  order: number; // higher = newer
};

export const categories: Category[] = [
  { slug: 'gold-rings', name: 'Gold Rings', image: photo(IMG.goldRingsBox, 700), blurb: 'Everyday and statement rings in 22K and 18K gold.' },
  { slug: 'diamond-rings', name: 'Diamond Rings', image: photo(IMG.haloDark, 700), blurb: 'Certified diamonds in classic and modern settings.' },
  { slug: 'engagement-rings', name: 'Engagement Rings', image: photo(IMG.spinelRing, 700), blurb: 'Solitaires and halos for the question that matters.' },
  { slug: 'wedding-rings', name: 'Wedding Rings', image: photo(IMG.stackedGold, 700), blurb: 'Bands made to be worn for a lifetime.' },
  { slug: 'gold-necklaces', name: 'Gold Necklaces', image: photo(IMG.womanNecklace, 700), blurb: 'From delicate layers to heritage statement pieces.' },
  { slug: 'earrings', name: 'Earrings', image: photo(IMG.sapphireEarrings, 700), blurb: 'Studs, hoops and drops for every occasion.' },
  { slug: 'bracelets', name: 'Bracelets', image: photo(IMG.goldChainBracelet, 700), blurb: 'Chain, tennis and charm bracelets.' },
  { slug: 'bangles', name: 'Bangles', image: photo(IMG.roseBracelet, 700), blurb: 'Traditional and contemporary bangles.' },
  { slug: 'pendants', name: 'Pendants', image: photo(IMG.diamondPendant, 700), blurb: 'Small pieces that carry big meaning.' },
  { slug: 'chains', name: 'Chains', image: photo(IMG.hangingPendants, 700), blurb: 'Rope, link and box chains by weight.' },
  { slug: 'bridal-jewellery', name: 'Bridal Jewellery', image: photo(IMG.pearlNecklace, 700), blurb: 'Complete sets for the wedding day.' },
  { slug: 'silver-jewellery', name: 'Silver Jewellery', image: photo(IMG.heartPendant, 700), blurb: '925 sterling silver, light and versatile.' },
];

export const collections = [
  { slug: 'heritage', name: 'Heritage Gold', blurb: 'Traditional Nepali gold craft, reimagined.', image: photo(IMG.pendantNecklace, 900) },
  { slug: 'everyday-fine', name: 'Everyday Fine', blurb: 'Light pieces made for daily wear.', image: photo(IMG.handsBracelet, 900) },
  { slug: 'bridal', name: 'Bridal Edit', blurb: 'Sets and statement pieces for the wedding season.', image: photo(IMG.diamondBracelet, 900) },
  { slug: 'brilliant', name: 'Brilliant Diamonds', blurb: 'Diamond-set rings, pendants and bracelets.', image: photo(IMG.haloDark, 900) },
];

const stdPolicies = [
  'Every piece ships with a hallmark / purity certificate.',
  '7-day exchange on unworn items with original packaging.',
  'Lifetime free cleaning and polishing at the shop.',
  'Insured delivery across Nepal; pickup available in store.',
];
const hours = ['Sun – Fri: 10:00 – 19:00', 'Saturday: 11:00 – 17:00'];

export const shops: Shop[] = [
  {
    slug: 'himalayan-gold-house', name: 'Himalayan Gold House', tagline: 'Hallmarked gold since 1994',
    city: 'Kathmandu', district: 'Kathmandu', address: 'New Road, Kathmandu 44600', phone: '+977 1 4221000', email: 'hello@himalayangold.example',
    hours, about: 'A third-generation gold house on New Road, known for 22K hallmarked chains, necklaces and heritage jewellery. Every piece is weighed and priced against the daily rate in front of you.',
    rating: 4.9, reviewCount: 312, since: 1994, verified: true, cover: photo(IMG.womanNecklace, 1600),
    categories: ['gold-necklaces', 'chains', 'gold-rings'], collections: ['Heritage Gold', 'Everyday Fine'], policies: stdPolicies,
    reviews: [
      { name: 'Sabina T.', rating: 5, text: 'Transparent pricing and a beautifully finished chain. Delivery was fast and well insured.', date: 'Oct 2026' },
      { name: 'Rajan K.', rating: 5, text: 'Bought my wife a necklace for Tihar. The hallmark certificate came with it.', date: 'Sep 2026' },
    ],
  },
  {
    slug: 'everest-diamonds', name: 'Everest Diamonds', tagline: 'Certified diamonds, honest prices',
    city: 'Kathmandu', district: 'Kathmandu', address: 'Durbar Marg, Kathmandu 44600', phone: '+977 1 4228800', email: 'care@everestdiamonds.example',
    hours, about: 'A diamond specialist offering certified solitaires, halos and eternity bands, with in-house sizing and a free first resize.',
    rating: 4.8, reviewCount: 188, since: 2008, verified: true, cover: photo(IMG.haloDark, 1600),
    categories: ['diamond-rings', 'engagement-rings', 'pendants'], collections: ['Brilliant Diamonds', 'Bridal Edit'], policies: stdPolicies,
    reviews: [
      { name: 'Anisha P.', rating: 5, text: 'Our engagement ring was exactly as photographed. Lovely, patient team.', date: 'Nov 2026' },
      { name: 'Dipesh G.', rating: 4, text: 'Great stone quality; resizing took a few days.', date: 'Aug 2026' },
    ],
  },
  {
    slug: 'lumbini-jewellers', name: 'Lumbini Jewellers', tagline: 'Rings and bands for every milestone',
    city: 'Lalitpur', district: 'Lalitpur', address: 'Mangal Bazaar, Patan 44700', phone: '+977 1 5522110', email: 'shop@lumbinijewellers.example',
    hours, about: 'Family-run Patan jewellers specialising in wedding bands, couple rings and everyday gold rings made on site.',
    rating: 4.7, reviewCount: 142, since: 2001, verified: true, cover: photo(IMG.stackedGold, 1600),
    categories: ['wedding-rings', 'gold-rings', 'bangles'], collections: ['Everyday Fine', 'Bridal Edit'], policies: stdPolicies,
    reviews: [{ name: 'Mina S.', rating: 5, text: 'Matching bands, finished beautifully and on time for the wedding.', date: 'Oct 2026' }],
  },
  {
    slug: 'newa-heritage-jewels', name: 'Newa Heritage Jewels', tagline: 'Newari craft in gold and gemstones',
    city: 'Bhaktapur', district: 'Bhaktapur', address: 'Taumadhi Square, Bhaktapur 44800', phone: '+977 1 6610020', email: 'info@newajewels.example',
    hours, about: 'Hand-finished filigree bangles, earrings and bracelets rooted in Newari goldsmithing traditions.',
    rating: 4.9, reviewCount: 97, since: 1987, verified: true, cover: photo(IMG.sapphireEarrings, 1600),
    categories: ['earrings', 'bangles', 'bracelets'], collections: ['Heritage Gold'], policies: stdPolicies,
    reviews: [{ name: 'Prakriti B.', rating: 5, text: 'The craftsmanship is on another level. Worth every rupee.', date: 'Sep 2026' }],
  },
  {
    slug: 'pokhara-silverworks', name: 'Pokhara Silverworks', tagline: '925 silver, designed lakeside',
    city: 'Pokhara', district: 'Kaski', address: 'Lakeside Road, Pokhara 33700', phone: '+977 61 462200', email: 'hi@pokharasilver.example',
    hours, about: 'Contemporary 925 sterling silver jewellery, light enough for daily wear and priced for gifting.',
    rating: 4.6, reviewCount: 76, since: 2015, verified: false, cover: photo(IMG.heartPendant, 1600),
    categories: ['silver-jewellery', 'pendants', 'bracelets'], collections: ['Everyday Fine'], policies: stdPolicies,
    reviews: [{ name: 'Oliver H.', rating: 5, text: 'Lovely silver pendant. Arrived in a gift box with a handwritten note.', date: 'Nov 2026' }],
  },
  {
    slug: 'terai-bridal-studio', name: 'Terai Bridal Studio', tagline: 'Complete bridal sets, made to order',
    city: 'Birgunj', district: 'Parsa', address: 'Adarshnagar, Birgunj 44300', phone: '+977 51 521100', email: 'brides@teraibridal.example',
    hours, about: 'A bridal specialist offering pearl, diamond and gold sets with styling advice and on-site fittings.',
    rating: 4.8, reviewCount: 121, since: 2011, verified: true, cover: photo(IMG.pearlNecklace, 1600),
    categories: ['bridal-jewellery', 'gold-necklaces', 'earrings'], collections: ['Bridal Edit'], policies: stdPolicies,
    reviews: [{ name: 'Sunita R.', rating: 5, text: 'The set was perfect for my wedding. They adjusted the necklace length for free.', date: 'Oct 2026' }],
  },
];

// `r`/`rc` are the legacy seeded rating fixtures. Phase 3 never surfaces them: mk()
// maps rating/reviewCount to null so sample-mode pages render no rating at all
// (public ratings are genuine-only, sourced from the Review table).
type Seed = Omit<Product, 'images' | 'order' | 'rating' | 'reviewCount' | 'popularity' | 'description'> & {
  imgs: string[];
  desc: string;
  r: number;
  rc: number;
  pop: number;
};
const mk = (seeds: Seed[]): Product[] =>
  seeds.map((s, i) => ({
    slug: s.slug, name: s.name, category: s.category, shop: s.shop, price: s.price, compareAt: s.compareAt,
    material: s.material, purity: s.purity, weight: s.weight, stone: s.stone, sizes: s.sizes, stock: s.stock,
    badge: s.badge, collection: s.collection, images: s.imgs.map((x) => photo(x, 1000)),
    description: s.desc, rating: null, reviewCount: null, popularity: s.pop, order: seeds.length - i,
  }));

const ringSizes = ['5', '6', '7', '8', '9', '10', '11'];
const none = 'None';

export const products: Product[] = mk([
  { slug: 'heritage-gold-band', name: 'Heritage Gold Band', category: 'gold-rings', shop: 'lumbini-jewellers', price: 58500, material: 'Gold', purity: '22K', weight: 5.2, stone: none, sizes: ringSizes, stock: 14, badge: 'Best seller', collection: 'Everyday Fine', imgs: [IMG.goldRingsBox, IMG.stackedGold], desc: 'A softly domed 22K band with a hand-polished finish. Simple enough to stack, substantial enough to wear alone.', r: 4.8, rc: 64, pop: 96 },
  { slug: 'stacked-gold-trio-rings', name: 'Stacked Gold Trio Rings', category: 'gold-rings', shop: 'lumbini-jewellers', price: 92000, material: 'Gold', purity: '18K', weight: 8.4, stone: 'Diamond accents', sizes: ringSizes, stock: 6, badge: 'New', collection: 'Everyday Fine', imgs: [IMG.stackedGold, IMG.goldRingsBox], desc: 'Three woven-texture bands set with small diamond accents, designed to be worn together or apart.', r: 4.7, rc: 31, pop: 82 },
  { slug: 'cabochon-stone-gold-ring', name: 'Cabochon Stone Gold Ring', category: 'gold-rings', shop: 'himalayan-gold-house', price: 47800, material: 'Gold', purity: '18K', weight: 4.1, stone: 'Jade, carnelian', sizes: ringSizes, stock: 9, collection: 'Heritage Gold', imgs: [IMG.stoneRings, IMG.goldRingsBox], desc: 'Smooth cabochon gemstones in warm 18K gold, a modern take on traditional stone rings.', r: 4.6, rc: 22, pop: 61 },
  { slug: 'halo-diamond-solitaire', name: 'Halo Diamond Solitaire', category: 'diamond-rings', shop: 'everest-diamonds', price: 385000, material: 'Platinum', purity: 'PT950', weight: 4.8, stone: '0.9 ct diamond, VS1', sizes: ringSizes, stock: 3, badge: 'Certified', collection: 'Brilliant Diamonds', imgs: [IMG.haloDark, IMG.spinelRing], desc: 'A centre diamond encircled by a pavé halo on a split shank. Comes with an independent grading certificate.', r: 4.9, rc: 48, pop: 91 },
  { slug: 'pink-spinel-halo-ring', name: 'Pink Spinel Halo Ring', category: 'diamond-rings', shop: 'everest-diamonds', price: 214000, material: 'Rose Gold', purity: '18K', weight: 3.6, stone: 'Pink spinel, diamonds', sizes: ringSizes, stock: 4, collection: 'Brilliant Diamonds', imgs: [IMG.spinelRing, IMG.haloDark], desc: 'A cushion-cut pink spinel framed in diamonds, set in warm rose gold.', r: 4.8, rc: 17, pop: 74 },
  { slug: 'classic-halo-engagement-ring', name: 'Classic Halo Engagement Ring', category: 'engagement-rings', shop: 'everest-diamonds', price: 298000, material: 'Gold', purity: '18K', weight: 4.2, stone: '0.7 ct diamond, VS2', sizes: ringSizes, stock: 5, badge: 'Best seller', collection: 'Bridal Edit', imgs: [IMG.haloDark, IMG.spinelRing], desc: 'Timeless halo setting with a brilliant-cut centre stone and diamond-set shoulders.', r: 4.9, rc: 73, pop: 98 },
  { slug: 'rose-gold-cushion-engagement', name: 'Rose Gold Cushion Engagement Ring', category: 'engagement-rings', shop: 'everest-diamonds', price: 246000, compareAt: 268000, material: 'Rose Gold', purity: '18K', weight: 3.4, stone: 'Cushion spinel, diamonds', sizes: ringSizes, stock: 2, collection: 'Bridal Edit', imgs: [IMG.spinelRing, IMG.haloDark], desc: 'A romantic coloured-stone alternative to the classic solitaire, pavé-set along the band.', r: 4.7, rc: 26, pop: 69 },
  { slug: 'plain-gold-wedding-band', name: 'Plain Gold Wedding Band', category: 'wedding-rings', shop: 'lumbini-jewellers', price: 64000, material: 'Gold', purity: '22K', weight: 6.0, stone: none, sizes: ringSizes, stock: 20, collection: 'Bridal Edit', imgs: [IMG.stackedGold, IMG.goldRingsBox], desc: 'A comfort-fit 22K wedding band, engraved free of charge in the shop.', r: 4.8, rc: 55, pop: 88 },
  { slug: 'couple-wedding-band-set', name: 'Couple Wedding Band Set', category: 'wedding-rings', shop: 'lumbini-jewellers', price: 118000, material: 'Gold', purity: '22K', weight: 11.4, stone: none, sizes: ringSizes, stock: 8, badge: 'Set of 2', collection: 'Bridal Edit', imgs: [IMG.goldRingsBox, IMG.stoneRings], desc: 'A matching his-and-hers pair finished by the same hand for a perfect match.', r: 4.8, rc: 39, pop: 79 },
  { slug: 'tilhari-gold-necklace', name: 'Tilhari Gold Necklace', category: 'gold-necklaces', shop: 'himalayan-gold-house', price: 485000, material: 'Gold', purity: '22K', weight: 38.5, stone: 'Gold beads', sizes: ['16"', '18"', '20"'], stock: 3, badge: 'Heritage', collection: 'Heritage Gold', imgs: [IMG.pendantNecklace, IMG.womanNecklace], desc: 'A heritage-inspired 22K necklace with a central pendant and hand-linked chain.', r: 5.0, rc: 41, pop: 93 },
  { slug: 'delicate-layered-necklace', name: 'Delicate Layered Necklace', category: 'gold-necklaces', shop: 'himalayan-gold-house', price: 76500, material: 'Gold', purity: '18K', weight: 6.8, stone: none, sizes: ['16"', '18"'], stock: 18, badge: 'New', collection: 'Everyday Fine', imgs: [IMG.womanNecklace, IMG.necklaceWoman], desc: 'Two fine chains with a small charm, made to layer with what you already wear.', r: 4.7, rc: 58, pop: 85 },
  { slug: 'layered-gold-chain-set', name: 'Layered Gold Chain Set', category: 'gold-necklaces', shop: 'himalayan-gold-house', price: 128000, material: 'Gold', purity: '22K', weight: 11.2, stone: none, sizes: ['16"', '18"', '20"'], stock: 7, collection: 'Everyday Fine', imgs: [IMG.necklaceWoman, IMG.womanNecklace], desc: 'A trio of graduated 22K chains that sit beautifully together or on their own.', r: 4.8, rc: 34, pop: 72 },
  { slug: 'sapphire-drop-earrings', name: 'Sapphire Drop Earrings', category: 'earrings', shop: 'newa-heritage-jewels', price: 176000, material: 'Gold', purity: '18K', weight: 7.9, stone: 'Sapphire, diamonds', sizes: ['One size'], stock: 4, badge: 'Statement', collection: 'Brilliant Diamonds', imgs: [IMG.sapphireEarrings, IMG.heartEarrings], desc: 'Pear-cut blue sapphires ringed with baguette and round diamonds.', r: 4.9, rc: 19, pop: 76 },
  { slug: 'twisted-gold-hoops', name: 'Twisted Gold Hoops', category: 'earrings', shop: 'newa-heritage-jewels', price: 39500, material: 'Gold', purity: '18K', weight: 3.8, stone: none, sizes: ['One size'], stock: 25, badge: 'Best seller', collection: 'Everyday Fine', imgs: [IMG.goldHoops, IMG.goldRingsBox], desc: 'Rope-twisted hoops with a lightweight hollow build for all-day comfort.', r: 4.8, rc: 102, pop: 99 },
  { slug: 'blue-heart-drop-earrings', name: 'Blue Heart Drop Earrings', category: 'earrings', shop: 'terai-bridal-studio', price: 21500, material: 'Gold', purity: '14K', weight: 2.2, stone: 'Crystal', sizes: ['One size'], stock: 30, collection: 'Everyday Fine', imgs: [IMG.heartEarrings, IMG.sapphireEarrings], desc: 'Deep-blue heart crystals on fine gold ear wires. A small, joyful gift.', r: 4.5, rc: 28, pop: 58 },
  { slug: 'gold-chain-link-bracelet', name: 'Gold Chain-Link Bracelet', category: 'bracelets', shop: 'newa-heritage-jewels', price: 112000, material: 'Gold', purity: '22K', weight: 12.6, stone: none, sizes: ['6.5"', '7"', '7.5"'], stock: 8, badge: 'Heritage', collection: 'Heritage Gold', imgs: [IMG.goldChainBracelet, IMG.handsBracelet], desc: 'Chunky hand-assembled links in 22K gold with a secure box clasp.', r: 4.8, rc: 37, pop: 80 },
  { slug: 'rose-gold-pave-bracelet', name: 'Rose Gold Pavé Bracelet', category: 'bracelets', shop: 'everest-diamonds', price: 168000, material: 'Rose Gold', purity: '18K', weight: 9.4, stone: 'Diamonds', sizes: ['6.5"', '7"'], stock: 5, collection: 'Brilliant Diamonds', imgs: [IMG.roseBracelet, IMG.diamondBracelet], desc: 'Interlaced scroll links set with pavé diamonds in rose gold.', r: 4.7, rc: 21, pop: 66 },
  { slug: 'diamond-tennis-bracelet', name: 'Diamond Tennis Bracelet', category: 'bracelets', shop: 'everest-diamonds', price: 420000, material: 'Platinum', purity: 'PT950', weight: 14.1, stone: '3.0 ct total diamonds', sizes: ['6.5"', '7"'], stock: 2, badge: 'Certified', collection: 'Brilliant Diamonds', imgs: [IMG.diamondBracelet, IMG.roseBracelet], desc: 'A continuous line of brilliant diamonds on a hand-finished platinum frame.', r: 4.9, rc: 15, pop: 70 },
  { slug: 'dainty-gold-bracelet', name: 'Dainty Gold Bracelet', category: 'bracelets', shop: 'himalayan-gold-house', price: 27800, material: 'Gold', purity: '18K', weight: 2.4, stone: none, sizes: ['6.5"', '7"'], stock: 22, collection: 'Everyday Fine', imgs: [IMG.handsBracelet, IMG.goldChainBracelet], desc: 'A fine chain bracelet with an adjustable clasp. Light enough to forget you are wearing it.', r: 4.6, rc: 47, pop: 83 },
  { slug: 'stacked-gold-bangles', name: 'Stacked Gold Bangles (Set of 4)', category: 'bangles', shop: 'lumbini-jewellers', price: 345000, material: 'Gold', purity: '22K', weight: 31.0, stone: none, sizes: ['2.4', '2.6', '2.8'], stock: 4, badge: 'Set of 4', collection: 'Heritage Gold', imgs: [IMG.stackedGold, IMG.goldChainBracelet], desc: 'Four textured 22K bangles sold as a set for the traditional stacked look.', r: 4.8, rc: 29, pop: 77 },
  { slug: 'rose-gold-filigree-bangle', name: 'Rose Gold Filigree Bangle', category: 'bangles', shop: 'newa-heritage-jewels', price: 134000, material: 'Rose Gold', purity: '18K', weight: 12.0, stone: 'Diamonds', sizes: ['2.4', '2.6', '2.8'], stock: 6, collection: 'Heritage Gold', imgs: [IMG.roseBracelet, IMG.goldChainBracelet], desc: 'Hand-pierced Newari filigree with diamond-set highlights.', r: 4.9, rc: 18, pop: 65 },
  { slug: 'cushion-diamond-pendant', name: 'Cushion Diamond Pendant', category: 'pendants', shop: 'everest-diamonds', price: 158000, material: 'Gold', purity: '18K', weight: 3.2, stone: '0.5 ct diamond', sizes: ['16"', '18"'], stock: 7, collection: 'Brilliant Diamonds', imgs: [IMG.diamondPendant, IMG.heartPendant], desc: 'A cushion halo pendant on a fine box chain, ready to gift.', r: 4.8, rc: 44, pop: 84 },
  { slug: 'open-heart-pendant', name: 'Open Heart Pendant', category: 'pendants', shop: 'pokhara-silverworks', price: 9800, material: 'Silver', purity: '925', weight: 2.9, stone: 'Cubic zirconia', sizes: ['16"', '18"'], stock: 40, badge: 'Gift pick', collection: 'Everyday Fine', imgs: [IMG.heartPendant, IMG.diamondPendant], desc: 'An open-heart outline set with sparkling stones on a bead chain.', r: 4.6, rc: 88, pop: 90 },
  { slug: 'charm-pendant-trio', name: 'Charm Pendant Trio', category: 'pendants', shop: 'himalayan-gold-house', price: 72000, material: 'Gold', purity: '22K', weight: 6.3, stone: none, sizes: ['One size'], stock: 11, collection: 'Heritage Gold', imgs: [IMG.hangingPendants, IMG.pendantNecklace], desc: 'Three hand-engraved charms in 22K gold, each wearable alone or together.', r: 4.7, rc: 16, pop: 55 },
  { slug: 'gold-rope-chain-22k', name: 'Gold Rope Chain 22K', category: 'chains', shop: 'himalayan-gold-house', price: 168000, material: 'Gold', purity: '22K', weight: 14.8, stone: none, sizes: ['18"', '20"', '22"'], stock: 12, badge: 'Best seller', collection: 'Heritage Gold', imgs: [IMG.goldChainBracelet, IMG.hangingPendants], desc: 'A classic rope chain sold by weight and priced against the daily gold rate.', r: 4.9, rc: 77, pop: 94 },
  { slug: 'fine-link-gold-chain', name: 'Fine Link Gold Chain', category: 'chains', shop: 'himalayan-gold-house', price: 54000, material: 'Gold', purity: '18K', weight: 4.6, stone: none, sizes: ['16"', '18"', '20"'], stock: 26, collection: 'Everyday Fine', imgs: [IMG.hangingPendants, IMG.pendantNecklace], desc: 'A fine cable chain, the right base for any pendant.', r: 4.7, rc: 51, pop: 75 },
  { slug: 'pearl-bridal-necklace', name: 'Pearl Bridal Necklace', category: 'bridal-jewellery', shop: 'terai-bridal-studio', price: 142000, material: 'Pearl', purity: 'AAA pearls', weight: 48.0, stone: 'Cultured pearls', sizes: ['16"', '18"'], stock: 5, badge: 'Bridal', collection: 'Bridal Edit', imgs: [IMG.pearlNecklace, IMG.diamondBracelet], desc: 'Matched cultured pearls with a diamond-set clasp, presented in a gift case.', r: 4.9, rc: 33, pop: 81 },
  { slug: 'bridal-diamond-bracelet', name: 'Bridal Diamond Bracelet', category: 'bridal-jewellery', shop: 'terai-bridal-studio', price: 268000, material: 'Platinum', purity: 'PT950', weight: 13.4, stone: '2.2 ct diamonds', sizes: ['6.5"', '7"'], stock: 3, collection: 'Bridal Edit', imgs: [IMG.diamondBracelet, IMG.pearlNecklace], desc: 'A sparkling bracelet sized to sit over bridal sleeves, with a safety clasp.', r: 4.8, rc: 14, pop: 60 },
  { slug: 'silver-heart-necklace', name: 'Silver Heart Necklace', category: 'silver-jewellery', shop: 'pokhara-silverworks', price: 7400, material: 'Silver', purity: '925', weight: 3.1, stone: 'Cubic zirconia', sizes: ['16"', '18"'], stock: 50, collection: 'Everyday Fine', imgs: [IMG.heartPendant, IMG.diamondPendant], desc: 'A bright 925 silver necklace that goes with everything.', r: 4.5, rc: 61, pop: 78 },
  { slug: 'silver-halo-pendant', name: 'Silver Halo Pendant', category: 'silver-jewellery', shop: 'pokhara-silverworks', price: 11200, material: 'Silver', purity: '925', weight: 4.4, stone: 'Cubic zirconia', sizes: ['16"', '18"'], stock: 33, badge: 'New', collection: 'Everyday Fine', imgs: [IMG.diamondPendant, IMG.heartPendant], desc: 'A halo-set pendant with the look of fine diamond jewellery at a gift-friendly price.', r: 4.6, rc: 24, pop: 63 },
]);

export const reviewsHome: (Review & { shop: string })[] = [
  { name: 'Sabina T.', rating: 5, text: 'I could compare three shops’ chains by weight and price in minutes. Ordered, delivered, insured — effortless.', date: 'Oct 2026', shop: 'Himalayan Gold House' },
  { name: 'Anisha P.', rating: 5, text: 'Found our engagement ring here. Seeing certified shops side by side gave us real confidence.', date: 'Nov 2026', shop: 'Everest Diamonds' },
  { name: 'Prakriti B.', rating: 5, text: 'Beautiful pieces and genuine shops. The filigree bangle looks even better in person.', date: 'Sep 2026', shop: 'Newa Heritage Jewels' },
];

// ---- helpers ----
export const npr = (n: number) => 'Rs. ' + Math.round(n).toLocaleString('en-IN');
export const stoneTypes = ['Diamond', 'Pearl', 'Sapphire', 'Spinel', 'Crystal', 'Jade', 'Cubic zirconia'];
export const stoneMatches = (p: Product, t: string) => p.stone.toLowerCase().includes(t.toLowerCase());
