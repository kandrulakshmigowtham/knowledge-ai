import { describe, it, expect } from 'vitest';
import { extractContent } from '../src/services/contentExtractor.service.js';

const ARTICLE_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <title>  Vector Databases   Explained </title>
    <meta name="description" content="A short guide to vector search.">
    <meta property="og:site_name" content="Example Blog">
    <meta name="author" content="Ada Lovelace">
    <style>.hidden { display: none }</style>
    <script>window.tracking = "TRACKING_SCRIPT";</script>
  </head>
  <body>
    <nav><a href="/">Home</a> <a href="/about">About us</a></nav>
    <main>
      <article>
        <h1>Vector Databases Explained</h1>
        <p>Vector databases store embeddings and find the closest ones to a query.</p>
        <h2>Why they matter</h2>
        <p>Semantic search finds meaning, not just keywords.<br>This is useful for retrieval.</p>
        <ul>
          <li>Cosine distance</li>
          <li>Inner product</li>
        </ul>
        <script>console.log("INLINE_SCRIPT")</script>
      </article>
      <aside>Related: Ten SEO tricks</aside>
    </main>
    <footer>Copyright Example Blog</footer>
  </body>
</html>`;

describe('extractContent (HTML)', () => {
  const result = extractContent({
    body: ARTICLE_PAGE,
    contentType: 'text/html; charset=utf-8',
    url: 'https://example.com/post',
  });

  it('reads the title from the <title> tag and tidies whitespace', () => {
    expect(result.title).toBe('Vector Databases Explained');
  });

  it('keeps the real content', () => {
    expect(result.text).toContain('Vector databases store embeddings');
    expect(result.text).toContain('Semantic search finds meaning, not just keywords.');
  });

  it('removes scripts, styles, navigation, sidebars and footers', () => {
    expect(result.text).not.toContain('TRACKING_SCRIPT');
    expect(result.text).not.toContain('INLINE_SCRIPT');
    expect(result.text).not.toContain('display: none');
    expect(result.text).not.toContain('About us');
    expect(result.text).not.toContain('SEO tricks');
    expect(result.text).not.toContain('Copyright');
  });

  it('keeps headings, line breaks and list items on separate lines', () => {
    const lines = result.text.split('\n');
    expect(lines).toContain('Why they matter');
    expect(lines).toContain('Semantic search finds meaning, not just keywords.');
    expect(lines).toContain('This is useful for retrieval.');
    expect(lines).toContain('- Cosine distance');
    expect(lines).toContain('- Inner product');
  });

  it('collects page metadata', () => {
    expect(result.metadata).toEqual({
      description: 'A short guide to vector search.',
      siteName: 'Example Blog',
      author: 'Ada Lovelace',
      language: 'en',
    });
    expect(result.truncated).toBe(false);
  });
});

describe('extractContent (edge cases)', () => {
  it('falls back to <h1>, then the host name, when there is no <title>', () => {
    const withH1 = extractContent({
      body: '<html><body><h1>My Heading</h1><p>Some body text that is long enough.</p></body></html>',
      contentType: 'text/html',
      url: 'https://example.com/x',
    });
    expect(withH1.title).toBe('My Heading');

    const noHeading = extractContent({
      body: '<html><body><p>Some body text that is long enough.</p></body></html>',
      contentType: 'text/html',
      url: 'https://example.com/x',
    });
    expect(noHeading.title).toBe('example.com');
  });

  it('uses the whole body when the page has no <main> or <article>', () => {
    const result = extractContent({
      body: '<html><body><div>First block of text.</div><div>Second block of text.</div></body></html>',
      contentType: 'text/html',
      url: 'https://example.com/',
    });
    expect(result.text).toBe('First block of text.\nSecond block of text.');
  });

  it('handles plain text responses', () => {
    const result = extractContent({
      body: 'Release notes\r\n\r\n\r\nVersion 1.2 fixes several bugs.',
      contentType: 'text/plain; charset=utf-8',
      url: 'https://example.com/notes.txt',
    });
    expect(result.title).toBe('Release notes');
    expect(result.text).toBe('Release notes\n\nVersion 1.2 fixes several bugs.');
  });

  it('cuts very long text at the limit and flags it', () => {
    const result = extractContent({
      body: `<html><body><p>${'word '.repeat(100)}</p></body></html>`,
      contentType: 'text/html',
      url: 'https://example.com/',
      maxChars: 50,
    });
    expect(result.text.length).toBeLessThanOrEqual(50);
    expect(result.truncated).toBe(true);
  });

  it('reports NO_CONTENT for pages that are empty once scripts are removed', () => {
    expect(() =>
      extractContent({
        body: '<html><body><div id="app"></div><script>render()</script></body></html>',
        contentType: 'text/html',
        url: 'https://example.com/spa',
      })
    ).toThrowError(expect.objectContaining({ code: 'NO_CONTENT', statusCode: 422 }));
  });
});

describe('extractContent (hostile input)', () => {
  it('does not crash on unpaired surrogates that make the HTML parser throw', () => {
    const result = extractContent({
      body: '<html><body><p>Hello \uDC00\uDC00 world, this is still readable text.</p></body></html>',
      contentType: 'text/html',
      url: 'https://example.com/',
    });
    expect(result.text).toContain('world, this is still readable text.');
  });

  it('either extracts or returns a clean PARSE_FAILED for extremely deep markup', () => {
    const body = `<html><body>${'<div>'.repeat(3000)}Deep content that should still be found.${'</div>'.repeat(3000)}</body></html>`;

    let result;
    let error;
    try {
      result = extractContent({ body, contentType: 'text/html', url: 'https://example.com/' });
    } catch (err) {
      error = err;
    }

    // Depending on stack size the parser may or may not cope; it must never surface a raw crash.
    if (error) {
      expect(error).toMatchObject({ code: 'PARSE_FAILED', statusCode: 422 });
    } else {
      expect(result.text).toContain('Deep content that should still be found.');
    }
  });
});

describe('extractContent (page furniture)', () => {
  const extract = (body) =>
    extractContent({ body, contentType: 'text/html', url: 'https://example.com/' }).text;

  const languages = ['Deutsch', 'Español', 'Français', 'Italiano', 'Polski', 'Português', 'Türkçe', 'Русский']
    .map((name) => `<li><a href="/${name}">${name}</a></li>`)
    .join('');

  it('removes a long list of short links such as a language picker', () => {
    const text = extract(
      `<html><body><main><ul>${languages}</ul><p>The real article text starts here.</p></main></body></html>`
    );
    expect(text).toContain('The real article text starts here.');
    expect(text).not.toContain('Deutsch');
    expect(text).not.toContain('Türkçe');
  });

  it('keeps long lists whose items are real sentences', () => {
    const items = Array.from({ length: 8 }, (_, i) => `<li>Step number ${i + 1} explains what to do next in detail.</li>`);
    const text = extract(`<html><body><main><ul>${items.join('')}</ul></main></body></html>`);
    expect(text).toContain('- Step number 1 explains what to do next in detail.');
    expect(text).toContain('- Step number 8 explains what to do next in detail.');
  });

  it('keeps long lists of links whose items are descriptive', () => {
    const items = Array.from(
      { length: 8 },
      (_, i) => `<li><a href="/p${i}">Guide ${i + 1}: how to configure the database for production use</a></li>`
    );
    const text = extract(`<html><body><main><ul>${items.join('')}</ul></main></body></html>`);
    expect(text).toContain('Guide 1: how to configure the database for production use');
  });

  it('removes citation markers and edit links but keeps the surrounding text', () => {
    const text = extract(
      `<html><body><main>
        <h2>History<span class="mw-editsection"><a href="/edit">edit</a></span></h2>
        <p>The method was introduced in 2020.<sup class="reference"><a href="#cite1">[1]</a></sup> It spread quickly.</p>
      </main></body></html>`
    );
    expect(text).toContain('The method was introduced in 2020. It spread quickly.');
    expect(text).not.toContain('[1]');
    expect(text).not.toContain('edit');
  });
});
