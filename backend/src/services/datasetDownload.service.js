import { lookup } from 'node:dns';
import { readFileSync } from 'node:fs';
import { Agent } from 'node:https';
import { BlockList } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { getCACertificates } from 'node:tls';
import { inflateRawSync } from 'node:zlib';
import axios from 'axios';
import { env } from '../config/env.js';
import { ApiError } from '../middlewares/errorHandler.js';
import { xlsxMime } from './incoming.service.js';

const nonPublic = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) nonPublic.addSubnet(network, bits, 'ipv4');

const air4thaiAgent = new Agent({
  // Air4Thai served a mismatched chain. These issuer certificates chain to ISRG Root X1.
  ca: [...getCACertificates('default'), readFileSync(new URL('../config/air4thai-ca-chain.pem', import.meta.url), 'utf8')],
  lookup(host, options, callback) {
    if (host !== 'air4thai.net') return callback(new Error('Disallowed source host.'));
    lookup(host, { family: 4, all: true }, (error, addresses) => {
      if (error) return callback(error);
      if (!addresses.length || addresses.some(({ address }) => nonPublic.check(address, 'ipv4'))) {
        return callback(new Error('Source host resolved to an unsupported address.'));
      }
      if (options.all) return callback(null, addresses);
      return callback(null, addresses[0].address, 4);
    });
  },
});

function invalidWorkbook() {
  return new ApiError(422, 'Air4Thai did not return a valid Excel workbook.', { code: 'INVALID_WORKBOOK' });
}

export function checkWorkbook(buffer) {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) throw invalidWorkbook();
  let end = buffer.length - 22;
  const minEnd = Math.max(0, end - 65535);
  while (end >= minEnd && (buffer.readUInt32LE(end) !== 0x06054b50
    || end + 22 + buffer.readUInt16LE(end + 20) !== buffer.length)) end--;
  if (end < minEnd) throw invalidWorkbook();
  const entries = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  if (buffer.readUInt32LE(end + 4) !== 0 || entries !== buffer.readUInt16LE(end + 8)
    || entries < 4 || entries > 4096 || offset + buffer.readUInt32LE(end + 12) !== end) throw invalidWorkbook();
  const directory = new Map();
  const directoryStart = offset;
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) throw invalidWorkbook();
    const nameStart = offset + 46;
    const nameEnd = nameStart + buffer.readUInt16LE(offset + 28);
    const next = nameEnd + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    if (next > end) throw invalidWorkbook();
    const name = buffer.toString('utf8', nameStart, nameEnd);
    const entry = {
      local: buffer.readUInt32LE(offset + 42), size: buffer.readUInt32LE(offset + 20),
      method: buffer.readUInt16LE(offset + 10), flags: buffer.readUInt16LE(offset + 8),
    };
    if (directory.has(name) || entry.local + 30 > directoryStart || entry.flags & 1) throw invalidWorkbook();
    directory.set(name, entry);
    offset = next;
  }
  if (offset !== end || ![...directory.keys()].some(name => /^xl\/worksheets\/sheet[^/]*\.xml$/.test(name))) {
    throw invalidWorkbook();
  }
  let workbookXml;
  for (const [name, tag] of [['[Content_Types].xml', 'Types'], ['_rels/.rels', 'Relationships'], ['xl/workbook.xml', 'workbook']]) {
    const entry = directory.get(name);
    if (!entry || buffer.readUInt32LE(entry.local) !== 0x04034b50 || ![0, 8].includes(entry.method)) throw invalidWorkbook();
    const nameStart = entry.local + 30;
    const nameEnd = nameStart + buffer.readUInt16LE(entry.local + 26);
    const start = nameEnd + buffer.readUInt16LE(entry.local + 28);
    if (start + entry.size > directoryStart || entry.size > 262144 || buffer.toString('utf8', nameStart, nameEnd) !== name) {
      throw invalidWorkbook();
    }
    try {
      const bytes = buffer.subarray(start, start + entry.size);
      const xml = (entry.method === 8 ? inflateRawSync(bytes, { maxOutputLength: 262144 }) : bytes).toString('utf8');
      if (!new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s|>)`).test(xml)) throw invalidWorkbook();
      if (name === 'xl/workbook.xml') workbookXml = xml;
    } catch {
      throw invalidWorkbook();
    }
  }
  return { hasDataSheet: /<(?:[\w-]+:)?sheet\s+[^>]*\bname\s*=\s*["']\s*DATA\s*["']/i.test(workbookXml) };
}

export async function readBounded(stream, limit, advertised, signal) {
  if (advertised !== undefined && Number(advertised) > limit) {
    stream.destroy();
    throw new ApiError(413, 'The dataset exceeds the download size limit.');
  }
  const parts = [];
  let size = 0;
  const onAbort = () => stream.destroy(signal.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    signal?.throwIfAborted();
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > limit) throw new ApiError(413, 'The dataset exceeds the download size limit.');
      parts.push(chunk);
    }
    return Buffer.concat(parts, size);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    stream.destroy();
  }
}

export async function downloadDataset({ sourceUrl, fileName }, request = axios.get) {
  const limit = env.maxDatasetDownloadSizeMb * 1048576;
  const signal = AbortSignal.timeout(env.datasetDownloadTimeoutMs);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await request(sourceUrl, {
        httpsAgent: air4thaiAgent, proxy: false, maxRedirects: 0, responseType: 'stream',
        validateStatus: () => true, signal, decompress: false,
        headers: { 'User-Agent': 'PM25-Weather-Analytics/1.0', Accept: `${xlsxMime}, application/octet-stream`, 'Accept-Encoding': 'identity' },
      });
      if (response.status !== 200) {
        response.data.destroy();
        if (attempt === 0 && [408, 429, 500, 502, 503, 504].includes(response.status)) {
          await delay(300, undefined, { signal });
          continue;
        }
        throw new ApiError(502, 'The Air4Thai source could not be downloaded.', {
          code: 'SOURCE_UNAVAILABLE', sourceStatus: response.status,
        });
      }
      const type = (response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (!fileName.endsWith('.xlsx') || !['', xlsxMime, 'application/octet-stream', 'application/zip', 'application/vnd.ms-excel', 'text/plain'].includes(type)) {
        response.data.destroy();
        throw invalidWorkbook();
      }
      const buffer = await readBounded(response.data, limit, response.headers['content-length'], signal);
      if (response.headers['content-length'] !== undefined && Number(response.headers['content-length']) !== buffer.length) {
        throw new ApiError(502, 'The Air4Thai download was incomplete.', { code: 'SOURCE_UNAVAILABLE' });
      }
      return buffer;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (signal.aborted) throw new ApiError(504, 'The Air4Thai download timed out.', { code: 'SOURCE_UNAVAILABLE' });
      if (attempt === 0 && ['ECONNRESET', 'EAI_AGAIN', 'ECONNREFUSED', 'ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)) continue;
      const tlsFailure = ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_HAS_EXPIRED',
        'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'ERR_TLS_CERT_ALTNAME_INVALID'].includes(error.code ?? error.cause?.code);
      throw new ApiError(502, tlsFailure ? 'Could not verify the Air4Thai TLS certificate.' : 'Could not connect to Air4Thai.', {
        code: 'SOURCE_UNAVAILABLE',
      });
    }
  }
  throw new ApiError(502, 'The Air4Thai source could not be downloaded.', { code: 'SOURCE_UNAVAILABLE' });
}
