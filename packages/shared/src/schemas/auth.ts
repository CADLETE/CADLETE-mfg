import { z } from 'zod';
import { COUNTRY_CODES } from '../countries';

/**
 * Sign-in and account rules. The API validates every request with these
 * schemas; the apps reuse them so a form shows the same message the server
 * would, without a round trip. The server check is the one that counts.
 */
export const emailSchema = z.string().trim().email('Enter a valid email address.').max(254);

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters.')
  .max(200)
  .refine((p) => /[A-Za-z]/.test(p) && /[0-9]/.test(p), 'Use at least one letter and one number.');

/** How strong a password looks, for the sign-up meter. The rule that counts is passwordSchema. */
export function passwordStrength(p: string): { score: 0 | 1 | 2 | 3; label: string } {
  if (!passwordSchema.safeParse(p).success) return { score: p.length === 0 ? 0 : 1, label: p.length === 0 ? '' : 'Too weak' };
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  return p.length >= 14 && classes >= 3 ? { score: 3, label: 'Strong' } : { score: 2, label: 'Good' };
}

export const TITLES = ['Mr', 'Ms', 'Mrs', 'Mx', 'Dr'] as const;
export const titleSchema = z.enum(TITLES);

export const countrySchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine((c) => COUNTRY_CODES.includes(c), 'Choose a country.');

export const phoneSchema = z
  .string()
  .trim()
  .max(40)
  .regex(/^\+?[0-9 ()\-.]{6,}$/, 'Enter a phone number with its country code, for example +91 98765 43210.');

/**
 * Customer sign-up. The form sends first and last name; `name` alone is still
 * accepted so older clients keep working.
 */
export const registerSchema = z
  .object({
    title: titleSchema.optional(),
    firstName: z.string().trim().min(1, 'Enter your first name.').max(60).optional(),
    lastName: z.string().trim().min(1, 'Enter your last name.').max(60).optional(),
    name: z.string().trim().min(2, 'Enter your full name.').max(120).optional(),
    email: emailSchema,
    password: passwordSchema,
    companyName: z.string().trim().max(160).optional(),
    phone: phoneSchema.optional(),
    country: countrySchema.optional(),
    postalCode: z.string().trim().max(16).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.name) return;
    if (!v.firstName) ctx.addIssue({ code: 'custom', path: ['firstName'], message: 'Enter your first name.' });
    if (!v.lastName) ctx.addIssue({ code: 'custom', path: ['lastName'], message: 'Enter your last name.' });
  });
export type RegisterInput = z.infer<typeof registerSchema>;

/** What the sign-up form itself requires (stricter than the API: country is asked for). */
export const registerFormSchema = z.object({
  title: titleSchema.optional(),
  firstName: z.string().trim().min(1, 'Enter your first name.').max(60),
  lastName: z.string().trim().min(1, 'Enter your last name.').max(60),
  email: emailSchema,
  password: passwordSchema,
  companyName: z.string().trim().max(160).optional(),
  phone: phoneSchema.optional(),
  country: countrySchema,
  postalCode: z.string().trim().max(16).optional(),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password.').max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const tokenSchema = z.string().min(20).max(200);

export const passwordResetRequestSchema = z.object({ email: emailSchema });
export const passwordResetConfirmSchema = z.object({ token: tokenSchema, password: passwordSchema });
export const verifyEmailSchema = z.object({ token: tokenSchema });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.').max(200),
  newPassword: passwordSchema,
});

/** Flattens a failed parse into { field: message } for form display. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.');
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

/** Any schema from this package, for helpers that validate a form with one. */
export type AnySchema = z.ZodType;
