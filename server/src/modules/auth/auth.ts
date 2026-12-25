import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router, type Request, type RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../../config.ts';
import { db } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { Limiter } from '../../limiter.ts';
import { visitorKey } from '../../visitor.ts';
import { hasBlockedWord } from '../chat/words.ts';

const derive = promisify<string, Buffer, number, Buffer>(scrypt);

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 32)).toString('hex')}`;
}
async function passwordMatches(password: string, stored: string) {
  const [salt, hash] = stored.split(':') as [string, string];
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

type User = { id: number; email: string; name: string; role: 'fan' | 'admin' };

const session = (u: User) => ({
  token: jwt.sign({ role: u.role }, config.JWT_SECRET, { subject: String(u.id), expiresIn: u.role === 'admin' ? '2h' : '7d' }),
  user: { id: u.id, email: u.email, name: u.name, role: u.role },
});

function readToken(req: Request) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) throw new HttpError(401, 'Log in first');
  try {
    const { sub, role } = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    return { userId: Number(sub), role };
  } catch {
    throw new HttpError(401, 'Your login has expired. Log in again');
  }
}

export const requireUser: RequestHandler = (req, res, next) => {
  res.locals.userId = readToken(req).userId;
  next();
};

/** For pages that need no login: who it is if there is a valid login, and null for everybody else. */
export const userIfLoggedIn = (req: Request): number | null => {
  try {
    return readToken(req).userId;
  } catch {
    return null;
  }
};

/** The token must come from an admin login, and the account must still be an admin. */
export const requireAdmin: RequestHandler = async (req, res, next) => {
  const { userId, role } = readToken(req);
  const { rows } = await db.query('SELECT role FROM users WHERE id = $1', [userId]);
  if (role !== 'admin' || rows[0]?.role !== 'admin') throw new HttpError(403, 'Admins only');
  res.locals.userId = userId;
  next();
};

const failures = new Limiter(5, 15 * 60_000);
export const signups = new Limiter(100, 60 * 60_000);

/** Every attempt counts, also a refused one. app.ts runs this before the body is read, so broken JSON counts too. */
export const limitSignups: RequestHandler = (req, _res, next) => {
  if (!signups.take(visitorKey(req))) throw new HttpError(429, 'Too many signups from your network. Try again in an hour');
  next();
};

const email = z.email().max(200).toLowerCase();
const password = z.string().min(6).max(128);
// Unknown fields, including any `role`, are dropped here.
const signupBody = z.object({ email, password, name: z.string().trim().min(1).max(40).refine((n) => !hasBlockedWord(n), 'choose another name') });
const loginBody = z.object({ email, password: z.string().max(128) });
const nobody = await hashPassword(randomBytes(16).toString('hex'));

export const auth = Router();

auth.post('/signup', async (req, res) => {
  const body = signupBody.parse(req.body);
  const { rows } = await db.query<User>(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, 'fan')
     ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
    [body.email, await hashPassword(body.password), body.name],
  );
  if (!rows[0]) throw new HttpError(409, 'That email already has an account');
  res.status(201).json(session(rows[0]));
});

auth.post('/login', async (req, res) => {
  const body = loginBody.parse(req.body);
  const key = `${body.email}|${visitorKey(req)}`;
  // Counted before the slow check, so parallel guesses cannot slip past the limit.
  if (!failures.take(key)) throw new HttpError(429, 'Too many failed logins. Try again in 15 minutes');
  const { rows } = await db.query<User & { password_hash: string }>('SELECT * FROM users WHERE email = $1', [body.email]);
  // Unknown emails do the same work, so timing does not reveal who has an account.
  const ok = await passwordMatches(body.password, rows[0]?.password_hash ?? nobody);
  if (!ok || !rows[0]) throw new HttpError(401, 'Wrong email or password');
  failures.clear(key);
  res.json(session(rows[0]));
});

/** The only way an admin is created. Changing ADMIN_PASSWORD and restarting changes the password. */
export async function ensureAdmin() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = config;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return;
  await db.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, 'Match admin', 'admin')
     ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash, role = 'admin'`,
    [ADMIN_EMAIL, await hashPassword(ADMIN_PASSWORD)],
  );
}
