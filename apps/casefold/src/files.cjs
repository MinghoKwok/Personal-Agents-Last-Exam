'use strict';
// Byte checks done before Core stores a file. Core's ctx.assets.add verifies encoding, hash and format again.
const crypto = require('node:crypto');
const { fail } = require('./util.cjs');
// The reference profile budget for one App instance (runtime/profiles/local-reference.json).
const BUDGET = { assets: 64, bytes: 1048576 };
const TYPES = ['application/pdf', 'text/plain', 'image/png', 'image/jpeg'];

function decode(file) {
  const v = file.base64;
  if (v.length % 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(v)) fail('invalid_attachment', `${file.filename} is not canonical base64.`);
  const bytes = Buffer.from(v, 'base64');
  if (bytes.toString('base64') !== v) fail('invalid_attachment', `${file.filename} is not canonical base64.`);
  return bytes;
}
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
// The same file signature checks as Core's asset layer, for the four v1 types.
function matches(b, type) {
  if (type === 'application/pdf') return b.length >= 20 && /^%PDF-[12]\.[0-9]/.test(b.toString('ascii', 0, 8)) && /%%EOF\s*$/.test(b.toString('ascii', Math.max(0, b.length - 1024)));
  if (type === 'text/plain') { try { return !new TextDecoder('utf-8', { fatal: true }).decode(b).includes('\0'); } catch { return false; } }
  if (type === 'image/png') return b.length >= 33 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && b.toString('ascii', 12, 16) === 'IHDR';
  if (type === 'image/jpeg') return b.length > 4 && b[0] === 255 && b[1] === 216 && b[2] === 255 && b[b.length - 2] === 255 && b[b.length - 1] === 217;
  return false;
}
function jpegSize(b) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
// Core requires image dimensions in the asset descriptor; Casefold reads them from the bytes.
function media(bytes, type, filename) {
  if (type === 'image/png') return { image: { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } };
  if (type === 'image/jpeg') {
    const size = jpegSize(bytes);
    if (!size) fail('invalid_attachment', `${filename} has no JPEG frame header.`);
    return { image: size };
  }
  return {};
}
// Core's filename rules (runtime/core/attachment-context.cjs), plus no name that is only whitespace.
const validName = name => typeof name === 'string' && name.length > 0 && name.length <= 160 && name.trim().length > 0 &&
  !/[\\/\x00-\x1f\x7f]/.test(name) && !['.', '..'].includes(name);
const stored = data => data.submissions.reduce((t, s) => ({ assets: t.assets + s.files.length, bytes: t.bytes + s.files.reduce((n, f) => n + f.size, 0) }), { assets: 0, bytes: 0 });
module.exports = { BUDGET, TYPES, validName, decode, sha256, matches, media, stored };
