import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { config } from './config.ts';

/**
 * One name for each address: IPv4 as it is, also when written as IPv6, and IPv6 by its first half (/64), because one home
 * or phone is given that many and could use a new one for every request. null when it is not an address.
 */
export function addressKey(address: string | undefined): string | null {
  const ip = address?.trim().replace(/%.*$/, '') ?? '';
  if (isIP(ip) === 4) return ip;
  if (!isIP(ip)) return null;
  const [head, tail] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split('::').map((half) => (half ? half.split(':') : [])) as [string[], string[]?];
  const parts = tail ? [...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail] : head;
  if (parts.slice(0, 5).every((p) => p === '0') && parts[5] === 'ffff') {
    return parts.slice(6).flatMap((p) => [parseInt(p, 16) >> 8, parseInt(p, 16) & 255]).join('.');
  }
  return `${parts.slice(0, 4).join(':')}::/64`;
}

/** Railway's private network, by name or by plain address. Its public edge always passes on the public name. */
const isPrivateHost = (host = '') => {
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return name === '' || name.endsWith('.railway.internal') || isIP(name) !== 0;
};

let warned = false;
/**
 * Who is asking, for every limit by address, over HTTP and WebSocket.
 *
 * Trust boundary: on Railway, the public edge replaces any X-Real-IP a visitor sends with the real address, so it is believed
 * there and nowhere else. X-Forwarded-For is never used, because its last entry can be a CDN. A request from inside our own
 * Railway environment skips the edge and could send any header, a false Host too. Only our own services can do that, and
 * none of them calls this app. Everywhere else, the address of the connection counts and headers do not.
 */
export function visitorKey({ headers, socket }: Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } }, onRailway = config.RAILWAY_ENVIRONMENT_ID !== undefined): string {
  const direct = addressKey(socket.remoteAddress) ?? 'unknown';
  if (!onRailway || isPrivateHost(headers.host)) return direct;
  const real = headers['x-real-ip'];
  const key = addressKey(Array.isArray(real) ? undefined : real);
  if (!key && !warned) {
    warned = true;
    console.error('X-Real-IP is missing or not an address, so visitors behind the same proxy share their limits');
  }
  return key ?? direct;
}
