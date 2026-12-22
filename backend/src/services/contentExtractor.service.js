import * as cheerio from 'cheerio';
import { limits } from '../config/limits.js';
import { AppError } from '../utils/AppError.js';
import { countWords, deriveTitle, normalizeText } from '../utils/text.js';

const MIN_TEXT_CHARS = 20;
const MIN_ROOT_CHARS = 200;

// Elements that never hold the page's real content.
const NOISE_SELECTORS = [
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'svg',
  'canvas',
  'input',
  'select',
  'textarea',
  'button',
  'nav',
  'footer',
  'aside',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="complementary"]',
  '[aria-hidden="true"]',
  '[hidden]',
  // Common page furniture (MediaWiki / Wikipedia): language menus, edit links, tables of
  // contents, navigation boxes and numbered citation markers like [1].
  '.mw-portlet-lang',
  '#p-lang-btn',
  '.vector-page-toolbar',
  '.mw-editsection',
  '.navbox',
  '.toc',
  '#toc',
  '.vector-toc',
  '#catlinks',
  '.printfooter',
  'sup.reference',
  '.mw-cite-backlink',
].join(',');

const BLOCK_SELECTOR =
  'p,div,section,article,blockquote,pre,tr,ul,ol,table,dl,dt,dd,figure,figcaption,hr';

function cleanLine(value) {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return 'Untitled page';
  }
}

function readMetadata($) {
  const meta = (selector) => cleanLine($(selector).first().attr('content'));

  const found = {
    description: (meta('meta[name="description"]') || meta('meta[property="og:description"]')).slice(0, 500),
    siteName: meta('meta[property="og:site_name"]'),
    author: meta('meta[name="author"]'),
    language: cleanLine($('html').first().attr('lang')),
  };

  return Object.fromEntries(Object.entries(found).filter(([, value]) => value));
}

function pickTitle($, url) {
  const title =
    cleanLine($('title').first().text()) ||
    cleanLine($('meta[property="og:title"]').first().attr('content')) ||
    cleanLine($('h1').first().text()) ||
    hostnameOf(url);
  return title.slice(0, limits.titleMaxChars);
}

// Removes lists that are mostly links with very short items: language pickers, tag clouds,
// "quick links" menus. A list of long linked items (article summaries, references) is kept.
function removeNavigationalLists($) {
  $('ul, ol').each((_, el) => {
    const list = $(el);
    const itemCount = list.children('li').length;
    if (itemCount < 6) return;

    const totalText = list.text().replace(/\s+/g, ' ').trim();
    if (!totalText) return;
    const linkText = list.find('a').text().replace(/\s+/g, ' ').trim();

    const linkShare = linkText.length / totalText.length;
    const wordsPerItem = countWords(totalText) / itemCount;
    if (linkShare >= 0.9 && wordsPerItem <= 4) list.remove();
  });
}

// Prefer <main> / [role=main] / <article> when they hold enough text; otherwise use <body>.
function pickRoot($) {
  for (const selector of ['main', '[role="main"]', 'article']) {
    const element = $(selector).first();
    if (element.length > 0 && element.text().trim().length >= MIN_ROOT_CHARS) return element;
  }
  return $('body').length > 0 ? $('body').first() : $.root();
}

// Turns the chosen element into readable text, keeping paragraph, heading and list breaks.
function renderText($, root) {
  root.find('br').replaceWith('\n');
  root.find('h1,h2,h3,h4,h5,h6').each((_, el) => {
    $(el).prepend('\n\n').append('\n\n');
  });
  root.find('li').each((_, el) => {
    $(el).prepend('- ').append('\n');
  });
  root.find('td,th').each((_, el) => {
    $(el).append(' ');
  });
  root.find(BLOCK_SELECTOR).each((_, el) => {
    $(el).append('\n');
  });

  const lines = root
    .text()
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim());
  return normalizeText(lines.join('\n'));
}

function extractHtml(html, url) {
  const $ = cheerio.load(html);

  // Read the title and metadata first: some of it lives in elements removed below.
  const metadata = readMetadata($);
  const title = pickTitle($, url);

  $(NOISE_SELECTORS).remove();
  removeNavigationalLists($);
  const text = renderText($, pickRoot($));

  return { title, text, metadata };
}

function extractPlain(body, url) {
  const text = normalizeText(body);
  const firstLine = text ? deriveTitle(text) : hostnameOf(url);
  return { title: firstLine.slice(0, limits.titleMaxChars), text, metadata: {} };
}

// Returns { title, text, truncated, metadata } or throws NO_CONTENT when nothing readable is found.
export function extractContent({ body, contentType = '', url, maxChars = limits.urlContentMaxChars }) {
  const isPlainText = /^text\/plain/i.test(contentType);

  // Replace any unpaired UTF-16 surrogates. Known parse5 7.x advisory (GHSA-wp8c-jm64-5g84):
  // two consecutive low surrogates make the HTML parser throw a RangeError.
  const safeBody = String(body).toWellFormed();

  let extracted;
  try {
    extracted = isPlainText ? extractPlain(safeBody, url) : extractHtml(safeBody, url);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(422, 'PARSE_FAILED', 'Could not read the content of this page');
  }
  const { title, text, metadata } = extracted;

  if (text.length < MIN_TEXT_CHARS) {
    throw new AppError(
      422,
      'NO_CONTENT',
      'Could not find readable text on this page. It may need JavaScript or a login to show its content.'
    );
  }

  if (text.length > maxChars) {
    return { title, text: text.slice(0, maxChars).trimEnd(), truncated: true, metadata };
  }
  return { title, text, truncated: false, metadata };
}
