// Import after setup.ts and before any server module. Every question to Groq is answered here, so ordinary tests
// never use the real, limited quota. tests/moderation.real.ts asks the real models.
process.env.GROQ_API_KEY = 'not-a-real-key';
const real = globalThis.fetch;

export const says = (verdict: string) => Response.json({ choices: [{ message: { content: JSON.stringify({ verdict }) } }], usage: { total_tokens: 60 } });
export const ai = {
  asked: [] as { model: string; text: string }[],
  reply: (_model: string, text: string): Response | Promise<Response> => says(/insult/.test(text) ? 'block' : 'allow'),
};
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.groq.com/')) return real(url, init);
  const { model, messages } = JSON.parse(String(init!.body));
  const { message: text } = JSON.parse(messages[1].content);
  ai.asked.push({ model, text });
  return ai.reply(model, text);
};
