import { AppError } from '../utils/AppError.js';

// "localhost:3001" -> "localhost", "[::1]:3001" -> "[::1]", missing or broken -> null.
export function hostnameOf(header) {
  if (typeof header !== 'string') return null;
  const value = header.trim().toLowerCase();
  if (value === '') return null;
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    return end === -1 ? null : value.slice(0, end + 1);
  }
  return value.split(':')[0] || null;
}

// Refuses requests whose Host header is not one of the expected names.
//
// The API has no login because it is meant for one person on one computer. That makes it a
// target for "DNS rebinding": a web page on another site makes its own domain point at
// 127.0.0.1, so the browser treats calls to this API as belonging to that page and lets it read
// the answers. Such requests still carry the attacker's domain in the Host header, so checking
// it closes the hole. Normal use (localhost, 127.0.0.1) is not affected.
export function hostGuard(allowedHosts) {
  const allowed = new Set(allowedHosts.map((host) => host.trim().toLowerCase()).filter(Boolean));

  return (req, res, next) => {
    const host = hostnameOf(req.headers.host);
    if (host && allowed.has(host)) return next();
    next(new AppError(403, 'HOST_NOT_ALLOWED', 'This address is not allowed to use the API'));
  };
}
