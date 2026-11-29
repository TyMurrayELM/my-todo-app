import { describe, it, expect } from 'vitest';
import {
  MAX_FILE_BYTES,
  MAX_FILE_NAME,
  MAX_FILES_PER_PERSON,
  displayFileName,
  storageExtension,
  storagePath,
  formatFileSize,
  fileProblem,
} from './files';

describe('displayFileName', () => {
  it('keeps an ordinary name', () => {
    expect(displayFileName('  Golf trip.pdf ')).toBe('Golf trip.pdf');
  });
  it('falls back when there is no name', () => {
    expect(displayFileName('')).toBe('File');
    expect(displayFileName(null)).toBe('File');
  });
  it('drops control characters', () => {
    expect(displayFileName('a\u0000b\n.pdf')).toBe('ab.pdf');
  });
  it('shortens a very long name but keeps the ending', () => {
    const out = displayFileName(`${'x'.repeat(400)}.pdf`);
    expect(out.length).toBe(MAX_FILE_NAME);
    expect(out.endsWith('.pdf')).toBe(true);
  });
});

describe('storageExtension and storagePath', () => {
  it('lower-cases a simple ending', () => {
    expect(storageExtension('Scan.PDF')).toBe('.pdf');
  });
  it('gives nothing for odd or missing endings', () => {
    expect(storageExtension('notes')).toBe('');
    expect(storageExtension('weird.é!')).toBe('');
    expect(storageExtension('a/../../b.p df')).toBe('');
  });
  it('builds owner/person/id.ext and never uses the typed name', () => {
    expect(storagePath('u1', 'p1', 'f1', '../../Evil name.PDF')).toBe('u1/p1/f1.pdf');
  });
});

describe('formatFileSize', () => {
  it('picks a sensible unit', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2 KB');
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.0 MB');
  });
  it('is blank for nonsense', () => {
    expect(formatFileSize('abc')).toBe('');
    expect(formatFileSize(-1)).toBe('');
  });
});

describe('fileProblem', () => {
  it('accepts a normal file', () => {
    expect(fileProblem({ size: 1000 }, 0)).toBeNull();
  });
  it('refuses an empty file', () => {
    expect(fileProblem({ size: 0 }, 0)).toMatch(/empty/);
  });
  it('refuses a file over the limit', () => {
    expect(fileProblem({ size: MAX_FILE_BYTES + 1 }, 0)).toMatch(/most is/);
  });
  it('refuses once the person is at the limit', () => {
    expect(fileProblem({ size: 1000 }, MAX_FILES_PER_PERSON)).toMatch(/most one person/);
  });
});
