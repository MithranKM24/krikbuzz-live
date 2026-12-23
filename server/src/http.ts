import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const onError: ErrorRequestHandler = (e, _req, res, next) => {
  if (res.headersSent) return next(e);
  if (e instanceof ZodError) {
    const issue = e.issues[0]!;
    return void res.status(400).json({ error: [issue.path.join('.'), issue.message].filter(Boolean).join(': ') });
  }
  // Errors from express.json (bad JSON, body too large) carry their own 4xx status.
  if (e instanceof HttpError || (e.status >= 400 && e.status < 500)) return void res.status(e.status).json({ error: e.message });
  console.error(e);
  res.status(500).json({ error: 'Something went wrong' });
};
