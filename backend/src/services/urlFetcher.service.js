import { Agent, fetch as undiciFetch } from 'undici';
import { limits } from '../config/limits.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import {
  BLOCKED_MESSAGE,
  assertHostIsPublic,
  createSafeLookup,
  defaultResolveHost,
  parseAndValidateUrl,
} from '../utils/ssrf.js';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const REQUEST_HEADERS = {
  'user-agent': 'KnowledgeAI/1.0 (personal knowledge inbox)',
  accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
};

const TIMEOUT_CODES = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'ETIMEDOUT',
]);

let defaultDispatcher;

// One shared HTTP client whose connections are checked by the safe DNS lookup.
function getDefaultDispatcher() {
  defaultDispatcher ??= new Agent({
    connect: { lookup: createSafeLookup(), timeout: 8000 },
    headersTimeout: 10000,
    bodyTimeout: 10000,
  });
  return defaultDispatcher;
}

// The HTTP client wraps the real reason in `cause`, so look through the chain.
function findErrorCode(err) {
  for (let current = err, depth = 0; current && depth < 4; current = current.cause, depth += 1) {
    if (current.code) return current.code;
  }
  return undefined;
}

function translateFetchError(err) {
  if (err instanceof AppError) return err;

  const code = findErrorCode(err);
  if (code === 'ESSRFBLOCKED') return new AppError(400, 'URL_BLOCKED', BLOCKED_MESSAGE);
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || TIMEOUT_CODES.has(code)) {
    return new AppError(504, 'FETCH_TIMEOUT', 'The website took too long to respond');
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new AppError(502, 'HOST_NOT_FOUND', 'Could not resolve the website address');
  }

  logger.warn({ err }, 'Fetching a web page failed');
  return new AppError(502, 'FETCH_FAILED', 'Could not fetch the website');
}

function isSupportedContentType(contentType) {
  return contentType === '' || /^(text\/html|application\/xhtml\+xml|text\/plain)/i.test(contentType);
}

async function discardBody(response) {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing useful to do if cancelling fails.
  }
}

function decodeBody(buffer, contentType) {
  const label = /charset=["']?([^;"'\s]+)/i.exec(contentType)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(label).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

async function readBodyWithLimit(response, maxBytes, contentType) {
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;

    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new AppError(422, 'CONTENT_TOO_LARGE', 'The page is too large to import');
    }
    chunks.push(value);
  }

  return decodeBody(Buffer.concat(chunks), contentType);
}

// Fetches a web page safely.
//  - only http/https, no credentials, no private or internal addresses
//  - redirects are followed by hand so every hop is validated again
//  - one overall time limit, a response size limit, and a content-type check
// `deps` exists so tests can replace the network and DNS.
export async function fetchPage(rawUrl, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? undiciFetch;
  const resolveHost = deps.resolveHost ?? defaultResolveHost;
  const dispatcher = deps.dispatcher ?? getDefaultDispatcher();
  const signal = AbortSignal.timeout(limits.fetchTimeoutMs);

  let current = parseAndValidateUrl(rawUrl);

  for (let hops = 0; hops <= limits.fetchMaxRedirects; hops += 1) {
    await assertHostIsPublic(current.hostname, resolveHost);

    let response;
    try {
      response = await fetchImpl(current.href, {
        method: 'GET',
        redirect: 'manual',
        signal,
        dispatcher,
        headers: REQUEST_HEADERS,
      });
    } catch (err) {
      throw translateFetchError(err);
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location');
      await discardBody(response);

      if (!location) {
        throw new AppError(502, 'FETCH_FAILED', 'The website sent a redirect without a destination');
      }

      let next;
      try {
        next = new URL(location, current).href;
      } catch {
        throw new AppError(502, 'FETCH_FAILED', 'The website sent an invalid redirect');
      }
      current = parseAndValidateUrl(next);
      continue;
    }

    if (!response.ok) {
      await discardBody(response);
      throw new AppError(502, 'FETCH_FAILED', `The website responded with HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!isSupportedContentType(contentType)) {
      await discardBody(response);
      throw new AppError(
        422,
        'UNSUPPORTED_CONTENT_TYPE',
        'Only web pages and plain text can be imported'
      );
    }

    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > limits.fetchMaxBytes) {
      await discardBody(response);
      throw new AppError(422, 'CONTENT_TOO_LARGE', 'The page is too large to import');
    }

    let body;
    try {
      body = await readBodyWithLimit(response, limits.fetchMaxBytes, contentType);
    } catch (err) {
      throw translateFetchError(err);
    }

    return { finalUrl: current.href, status: response.status, contentType, body };
  }

  throw new AppError(502, 'TOO_MANY_REDIRECTS', 'The website redirected too many times');
}
