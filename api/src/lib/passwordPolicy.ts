import { z } from "zod";

/** At least 12 characters with a letter and a number. */
export const passwordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters")
  .max(200)
  .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), "Password needs letters and numbers");

export const PASSWORD_RULE_TEXT = "At least 12 characters, with letters and numbers.";
