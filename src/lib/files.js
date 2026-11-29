// Files attached to a person (People screen). Pure helpers: no React, no
// Supabase.

export const FILES_BUCKET = 'person-files';
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_FILES_PER_PERSON = 30;
export const MAX_FILE_NAME = 200;

// The name shown for a file: what it was called on the device, trimmed and
// kept to a sane length (the ending is kept when the middle has to go).
export const displayFileName = (name) => {
  // without control characters (line breaks, nulls and the like)
  const clean = Array.from(String(name ?? ''))
    .filter((ch) => ch.codePointAt(0) > 31 && ch.codePointAt(0) !== 127)
    .join('')
    .trim();
  if (!clean) return 'File';
  if (clean.length <= MAX_FILE_NAME) return clean;
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : '';
  return clean.slice(0, MAX_FILE_NAME - ext.length) + ext;
};

// The ending to store a file under: letters and digits only, lower case.
// Storage keys are picky about characters, so the real name stays in the
// database and the stored object is just an id plus this.
export const storageExtension = (name) => {
  const match = /\.([A-Za-z0-9]{1,10})$/.exec(String(name ?? '').trim());
  return match ? `.${match[1].toLowerCase()}` : '';
};

// Where a file lives in storage. The first folder is the owner's id: the
// storage rules only let an account reach its own folder.
export const storagePath = (userId, personId, fileId, name) =>
  `${userId}/${personId}/${fileId}${storageExtension(name)}`;

export const formatFileSize = (bytes) => {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

// Why a file can't be attached, or null when it can
export const fileProblem = (file, countSoFar) => {
  if (countSoFar >= MAX_FILES_PER_PERSON) {
    return `${MAX_FILES_PER_PERSON} files is the most one person can have.`;
  }
  if (!file || !(file.size > 0)) return 'That file is empty.';
  if (file.size > MAX_FILE_BYTES) {
    return `That file is ${formatFileSize(file.size)}. The most is ${formatFileSize(MAX_FILE_BYTES)}.`;
  }
  return null;
};
