import { z } from 'zod';

const blank = z.literal('').transform(() => undefined);
const optional = <T extends z.ZodType>(t: T) => z.union([blank, t]).optional();

// Fails at startup, naming the bad setting, instead of running with a weak or missing secret.
export const config = z
  .object({
    DATABASE_URL: z.string().min(1),
    PORT: z.coerce.number().default(3000),
    JWT_SECRET: z.string().min(32),
    MATCH_SECRET: z.string().min(32),
    ADMIN_EMAIL: optional(z.email().toLowerCase()),
    ADMIN_PASSWORD: optional(z.string().min(16)),
    GROQ_API_KEY: optional(z.string()),
    RAILWAY_ENVIRONMENT_ID: optional(z.string()), // set by Railway itself, never by us: see visitor.ts
    COMMENTARY_FILE: optional(z.string()), // tests use their own
    BALL_MS: z.coerce.number().default(2300), // tests bowl faster
  })
  .parse(process.env);
