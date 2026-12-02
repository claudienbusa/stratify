import { z } from "zod";

const languageSchema = z
  .string()
  .trim()
  .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "Invalid language code")
  .optional();

export const rewriteSchema = z.object({
  text: z.string().trim().min(20).max(10000),
  tone: z.string().trim().min(1).max(200).optional(),
  lang: languageSchema,
});

export const hookSchema = z.object({
  text: z.string().trim().min(20).max(10000),
  lang: languageSchema,
});

export const hashtagsSchema = z.object({
  text: z.string().trim().min(20).max(10000),
  platform: z.enum([
    "linkedin",
    "twitter",
    "instagram",
    "tiktok",
  ]).optional(),
  lang: languageSchema,
});

export const brandProfileSchema = z.object({
  brandName: z.string().trim().max(120),
  description: z.string().trim().max(2000),
  industry: z.string().trim().max(200),
  targetAudience: z.string().trim().max(1000),
  tone: z.string().trim().max(500),
  writingStyle: z.string().trim().max(1000),
  values: z.string().trim().max(1000),
  preferredWords: z.string().trim().max(1000),
  avoidedWords: z.string().trim().max(1000),
  customInstructions: z.string().trim().max(2000),
});
