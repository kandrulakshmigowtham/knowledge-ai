import dns from 'node:dns/promises';
import net from 'node:net';
import { AppError } from './AppError.js';
import { isPrivateIp } from './ipAddress.js';

export const BLOCKED_MESSAGE = 'This URL points to a private or disallowed address and cannot be fetched';

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa'];

// Raised from the connection-time DNS lookup when an address is not allowed.
export class SsrfBlockedError extends Error {
  constructor(hostname) {
    super(`Blocked connection to a disallowed address for host ${hostname}`);
    this.name = 'SsrfBlockedError';
    this.code = 'ESSRFBLOCKED';
  }
}

function blockedError() {
  return new AppError(400, 'URL_BLOCKED', BLOCKED_MESSAGE);
}

function stripBrackets(hostname) {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
}

// Parses and checks a user-supplied URL. Returns a URL object without the #fragment.
// IP literals (including odd forms like http://2130706433/, which the URL parser
// normalizes to 127.0.0.1) are checked here, because the OS never does a DNS lookup for them.
export function parseAndValidateUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw new AppError(
      400,
      'INVALID_URL',
      'The URL is not valid. Include the full address, starting with http:// or https://'
    );
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError(400, 'INVALID_URL', 'Only http and https URLs are supported');
  }
  if (url.username || url.password) {
    throw new AppError(400, 'INVALID_URL', 'URLs that contain a username or password are not allowed');
  }

  const host = stripBrackets(url.hostname);
  if (!host) {
    throw new AppError(400, 'INVALID_URL', 'The URL has no host name');
  }

  if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw blockedError();
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw blockedError();
  }

  url.hash = '';
  return url;
}

export function defaultResolveHost(hostname) {
  return dns.lookup(hostname, { all: true });
}

// Early check: resolves the host name and refuses it if ANY address is not public.
export async function assertHostIsPublic(hostname, resolveHost = defaultResolveHost) {
  const host = stripBrackets(hostname);

  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw blockedError();
    return;
  }

  let addresses;
  try {
    addresses = await resolveHost(host);
  } catch (err) {
    if (err?.code === 'ENOTFOUND' || err?.code === 'EAI_AGAIN') {
      throw new AppError(502, 'HOST_NOT_FOUND', 'Could not resolve the website address');
    }
    throw new AppError(502, 'FETCH_FAILED', 'Could not look up the website address');
  }

  if (!addresses || addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
    throw blockedError();
  }
}

// DNS lookup function used by the HTTP client when it opens a connection.
// The early check above can be defeated by DNS rebinding (a host that answers with a public
// address first and a private one a moment later). Checking again here, at the moment the
// connection is made, closes that gap: the address that is validated is the address that is used.
export function createSafeLookup(resolveHost = defaultResolveHost) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }

    resolveHost(hostname).then(
      (addresses) => {
        if (!addresses || addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
          return callback(new SsrfBlockedError(hostname));
        }

        const usable =
          options.family === 4 || options.family === 6
            ? addresses.filter((a) => a.family === options.family)
            : addresses;
        if (usable.length === 0) {
          return callback(new SsrfBlockedError(hostname));
        }

        if (options.all) return callback(null, usable);
        return callback(null, usable[0].address, usable[0].family);
      },
      (err) => callback(err)
    );
  };
}
