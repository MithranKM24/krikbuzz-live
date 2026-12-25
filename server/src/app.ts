import express from 'express';
import { db } from './db.ts';
import { HttpError, onError } from './http.ts';
import { ask } from './modules/ask/ask.ts';
import { auth, limitSignups } from './modules/auth/auth.ts';
import { chat } from './modules/chat/chat.ts';
import { matches } from './modules/matches/matches.ts';
import { predictions } from './modules/predictions/predictions.ts';

export const app = express();
app.disable('x-powered-by');
app.post('/api/auth/signup', limitSignups);
app.use(express.json({ limit: '10kb' }));

app.get('/api/health', (_req, res) => void res.json({ status: 'ok' }));
app.get('/api/health/match', async (_req, res) => {
  const { rowCount } = await db.query(`SELECT 1 FROM matches WHERE id = 'demo' AND last_ball_at > now() - interval '30 seconds'`);
  res.status(rowCount ? 200 : 503).json({ status: rowCount ? 'ok' : 'no recent ball' });
});
app.use('/api/auth', auth);
app.use('/api/matches', matches, predictions, chat, ask);
app.use('/api', () => {
  throw new HttpError(404, 'Not found');
});
app.use((_req, res, next) => {
  // Only our own files may run. The login token is in the browser, so a foreign script must never get in.
  res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  next();
});
app.use(express.static('web/dist'));
app.use(onError);
