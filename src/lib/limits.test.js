import { describe, it, expect } from 'vitest';
import { charsOver, parseLink } from './limits';

describe('charsOver', () => {
  it('is 0 up to the limit and counts what is past it', () => {
    expect(charsOver('a'.repeat(500))).toBe(0);
    expect(charsOver('a'.repeat(512))).toBe(12);
    expect(charsOver('abcd', 3)).toBe(1);
  });
  it('ignores the spaces around the text', () => {
    expect(charsOver(`  ${'a'.repeat(500)}  `)).toBe(0);
  });
});

describe('parseLink', () => {
  it('adds https:// when it is missing', () => {
    expect(parseLink(' example.com/a ')).toEqual({ url: 'https://example.com/a', error: null });
    expect(parseLink('http://example.com').url).toBe('http://example.com');
  });
  it('treats blank as no link', () => {
    expect(parseLink('  ')).toEqual({ url: '', error: null });
  });
  it('says why a bad or too long link was not saved', () => {
    expect(parseLink('dentist booking page').error).toMatch(/isn’t a web address/);
    expect(parseLink('example.com/' + 'a'.repeat(2000)).error).toMatch(/too long/);
  });
});
