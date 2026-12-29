import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

// Chromium uses the native file path bytes to identify an unpacked extension.
export function extensionId() {
  const encoding = process.platform === 'win32' ? 'utf16le' : 'utf8';
  const bytes = createHash('sha256').update(resolve('.'), encoding).digest().subarray(0, 16);
  return Array.from(bytes, b => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('');
}
