import { describe, expect, it } from 'vitest';
import { getHostname, isLocalHost, isNewTabUrl, urlIdentityWithoutQuery } from './url';

describe('isNewTabUrl', () => {
  it.each([
    '',
    '   ',
    'about:blank',
    'about:newtab',
    'chrome://newtab/',
    'CHROME://NEWTAB',
    'edge://newtab/',
    'chrome-search://local-ntp/local-ntp.html',
    'chrome-extension://abcdefghijklmnop/src/newtab/index.html',
  ])('identifies %s as a new-tab URL', (url) => {
    expect(isNewTabUrl(url)).toBe(true);
  });

  it.each([
    'https://example.com',
    'http://localhost:3000/newtab',
    'HTTPS://EXAMPLE.COM/newtab',
    'chrome://settings',
    'chrome-extension://abcdefghijklmnop/src/options/index.html',
    'file:///Users/test/index.html',
  ])('does not treat %s as a new-tab URL', (url) => {
    expect(isNewTabUrl(url)).toBe(false);
  });
});

describe('urlIdentityWithoutQuery', () => {
  it('treats URLs that differ only by query string as the same page', () => {
    expect(urlIdentityWithoutQuery('https://example.com/page?x=1')).toBe(
      urlIdentityWithoutQuery('https://example.com/page?x=2&y=3'),
    );
    expect(urlIdentityWithoutQuery('https://example.com/page?x=1')).toBe('https://example.com/page');
  });

  it('keeps path and hash differences', () => {
    expect(urlIdentityWithoutQuery('https://example.com/a')).not.toBe(
      urlIdentityWithoutQuery('https://example.com/b'),
    );
    expect(urlIdentityWithoutQuery('https://example.com/page#one')).not.toBe(
      urlIdentityWithoutQuery('https://example.com/page#two'),
    );
  });

  it('treats Google searches as the same page and distinct from the homepage', () => {
    const first =
      'https://www.google.com/search?q=test&sca_esv=0e0254c1b221c0d5&source=hp';
    const second =
      'https://www.google.com/search?q=test%27&sca_esv=0e0254c1b221c0d5&source=hp';
    expect(urlIdentityWithoutQuery(first)).toBe('https://www.google.com/search');
    expect(urlIdentityWithoutQuery(second)).toBe('https://www.google.com/search');
    expect(urlIdentityWithoutQuery('https://www.google.com/')).toBe('https://www.google.com/');
    expect(urlIdentityWithoutQuery(first)).not.toBe(
      urlIdentityWithoutQuery('https://www.google.com/'),
    );
  });

  it('ignores new-tab and blank pages', () => {
    expect(urlIdentityWithoutQuery('about:blank')).toBeUndefined();
    expect(urlIdentityWithoutQuery('chrome://newtab/')).toBeUndefined();
    expect(urlIdentityWithoutQuery('not a url')).toBeUndefined();
  });
});

describe('getHostname & isLocalHost', () => {
  it('strips leading www. and handles non-host URLs', () => {
    expect(getHostname('https://www.github.com/org/repo')).toBe('github.com');
    expect(getHostname('about:blank')).toBe('');
    expect(getHostname('file:///Users/test/index.html')).toBe('');
    expect(getHostname('not a url')).toBe('');
  });

  it('detects private and loopback hosts', () => {
    expect(isLocalHost('localhost')).toBe(true);
    expect(isLocalHost('192.168.1.10')).toBe(true);
    expect(isLocalHost('172.16.0.1')).toBe(true);
    expect(isLocalHost('172.32.0.1')).toBe(false);
    expect(isLocalHost('github.com')).toBe(false);
  });
});
