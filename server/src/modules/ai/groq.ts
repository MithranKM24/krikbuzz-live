import { config } from '../../config.ts';

export class GroqError extends Error {
  /** Seconds to wait, when Groq says a limit was reached. */
  retryAfter: number | undefined;
  constructor(message: string, retryAfter?: number) {
    super(message);
    this.retryAfter = retryAfter;
  }
}

type Options = { effort?: 'none' | 'low'; maxTokens?: number; timeoutMs?: number; temperature?: number };
export async function askGroq(model: string, system: string, user: string, { effort = 'low', maxTokens = 5000, timeoutMs = 60_000, temperature }: Options = {}): Promise<{ json: unknown; tokens: number }> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${config.GROQ_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      response_format: { type: 'json_object' },
      reasoning_effort: effort,
      temperature,
      max_completion_tokens: maxTokens,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 429) throw new GroqError('limit reached, waiting', Number(res.headers.get('retry-after')) || 60);
  if (!res.ok) throw new GroqError(`Groq answered ${res.status}`);
  const body = (await res.json()) as { choices: { message: { content: string } }[]; usage: { total_tokens: number; prompt_tokens_details?: { cached_tokens?: number } } };
  // Groq does not count cached prompt tokens towards the limits.
  const tokens = body.usage.total_tokens - (body.usage.prompt_tokens_details?.cached_tokens ?? 0);
  return { json: JSON.parse(body.choices[0]!.message.content), tokens };
}
