import { z } from 'zod';
import { isPasswordHash } from '../infrastructure/security/password.js';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    WEBHOOK_SECRET: z.string().min(16, 'WEBHOOK_SECRET precisa ter ao menos 16 caracteres'),
    PANEL_PASSWORD_HASH: z
      .string()
      .default('')
      .refine((value) => value === '' || isPasswordHash(value), {
        message: 'PANEL_PASSWORD_HASH inválido. Gere com `npm run hash-password`.',
      }),
    SESSION_SECRET: z.string().default(''),
    SMSMAIS_BASE_URL: z.url().default('https://smsmais.com'),
    SMSMAIS_TOKEN: z.string().default(''),
    OPENAI_BASE_URL: z.url().default('https://api.openai.com/v1'),
    OPENAI_API_KEY: z.string().default(''),
    OPENAI_MODEL: z.string().min(1).default('gpt-6-luna'),
    OPENAI_EMBEDDING_MODEL: z.string().min(1).default('text-embedding-3-small'),
  })
  .superRefine((env, context) => {
    if (env.NODE_ENV === 'production' && env.PANEL_PASSWORD_HASH === '') {
      context.addIssue({
        code: 'custom',
        path: ['PANEL_PASSWORD_HASH'],
        message: 'Obrigatório em produção: o painel não sobe sem senha.',
      });
    }
    if (env.PANEL_PASSWORD_HASH !== '' && env.SESSION_SECRET.length < 32) {
      context.addIssue({
        code: 'custom',
        path: ['SESSION_SECRET'],
        message: 'Precisa ter ao menos 32 caracteres aleatórios quando há senha no painel.',
      });
    }
  });

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Configuração inválida:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
