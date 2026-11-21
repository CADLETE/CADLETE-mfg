import { z } from 'zod';
import { countrySchema, phoneSchema, titleSchema } from './auth';

/** Empty strings from forms mean "not given". */
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().trim().max(max).optional());

export const profileSchema = z.object({
  title: z.preprocess(blankToUndefined, titleSchema.optional()),
  name: z.string().trim().min(2, 'Enter your full name.').max(120),
  phone: z.preprocess(blankToUndefined, phoneSchema.optional()),
});
export type ProfileInput = z.infer<typeof profileSchema>;

export const companySchema = z.object({
  name: z.string().trim().min(2, 'Enter the company name.').max(160),
  country: z.preprocess(blankToUndefined, countrySchema.optional()),
  postalCode: optionalText(16),
  /** GSTIN, VAT number or similar. Checked by finance, not by this form. */
  taxId: optionalText(40),
  website: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .max(200)
      .regex(/^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i, 'Enter a web address such as example.com.')
      .optional(),
  ),
});
export type CompanyInput = z.infer<typeof companySchema>;

export const addressSchema = z.object({
  label: optionalText(60),
  line1: z.string().trim().min(3, 'Enter the street address.').max(200),
  line2: optionalText(200),
  city: z.string().trim().min(2, 'Enter the city.').max(100),
  region: optionalText(100),
  postalCode: optionalText(16),
  country: countrySchema,
  isDefault: z.boolean().default(false),
});
export type AddressInput = z.infer<typeof addressSchema>;

export const projectSchema = z.object({
  name: z.string().trim().min(2, 'Give the project a name.').max(120),
  description: optionalText(1000),
  /** The customer's own PO number or internal code. */
  customerReference: optionalText(80),
});
export type ProjectInput = z.infer<typeof projectSchema>;

export const projectUpdateSchema = projectSchema.partial().extend({ status: z.enum(['ACTIVE', 'ARCHIVED']).optional() });
