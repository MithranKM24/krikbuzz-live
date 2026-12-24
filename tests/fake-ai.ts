// Import after setup.ts and before any server module. Every question to Groq is answered here, so ordinary tests
// never use the real, limited quota. tests/moderation.real.ts asks the real models.
process.env.GROQ_API_KEY = 'not-a-real-key';
const real = globalThis.fetch;

export const replies = (json: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(json) } }], usage: { total_tokens: 60 } });
export const says = (verdict: string) => replies({ verdict });
export const ai = {
  asked: [] as { model: string; text: string }[],
  reply: (_model: string, text: string, _meanings?: unknown[]): Response | Promise<Response> => says(/insult/.test(text) ? 'block' : 'allow'),
};
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.groq.com/')) return real(url, init);
  const { model, messages } = JSON.parse(String(init!.body));
  const { message, question, meanings } = JSON.parse(messages[1].content);
  const text = message ?? question;
  ai.asked.push({ model, text });
  // Like the real fetch, it gives up when the caller's time is over.
  const gaveUp = new Promise<never>((_, fail) => init!.signal?.addEventListener('abort', () => fail(init!.signal!.reason)));
  return Promise.race([ai.reply(model, text, meanings), gaveUp]);
};
