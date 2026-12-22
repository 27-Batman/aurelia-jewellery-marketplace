import { z } from 'zod';

export const vendorApplicationSchema = z.object({
  ownerName: z.string().trim().min(2, 'Enter the owner name'),
  shopName: z.string().trim().min(2, 'Enter the shop name'),
  email: z.string().trim().email('Enter a valid email'),
  phone: z.string().trim().regex(/^[+0-9\s-]{7,16}$/, 'Enter a valid phone number'),
  address: z.string().trim().min(5, 'Enter the shop address'),
  city: z.string().trim().min(2, 'Enter the city'),
  district: z.string().trim().min(2, 'Enter the district'),
  registration: z.string().trim().min(3, 'Enter the business registration number'),
  panVat: z.string().trim().optional(),
  files: z.object({ logo: z.string().optional(), cover: z.string().optional(), documents: z.array(z.string()).optional() }).optional(),
});
export type VendorApplication = z.infer<typeof vendorApplicationSchema>;
