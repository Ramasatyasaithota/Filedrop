// File storage layer. Two interchangeable backends:
//   - Backblaze B2 (S3-compatible API)  -> used when env.BUCKET is NOT bound (no credit card needed)
//   - Cloudflare R2 (binding)            -> used automatically when an R2 bucket is bound as BUCKET
import { AwsClient } from 'aws4fetch';

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const sha256hex = async (text) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');

// ---------- Cloudflare R2 ----------
const r2 = (env) => ({
  hashParts: false,
  async create(key, type) {
    const mp = await env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: type } });
    return mp.uploadId;
  },
  async part(key, uploadId, n, body) {
    const p = await env.BUCKET.resumeMultipartUpload(key, uploadId).uploadPart(n, body);
    return p.etag;
  },
  async complete(key, uploadId, parts) {
    const o = await env.BUCKET.resumeMultipartUpload(key, uploadId).complete(parts);
    return o.size;
  },
  async abort(key, uploadId) {
    await env.BUCKET.resumeMultipartUpload(key, uploadId).abort();
  },
  async remove(key) {
    await env.BUCKET.delete(key);
  },
  async get(key, range) {
    const o = await env.BUCKET.get(key, range ? { range } : undefined);
    return o ? o.body : null;
  },
});

// ---------- Backblaze B2 (S3 API) ----------
const b2 = (env) => {
  for (const k of ['B2_KEY_ID', 'B2_APP_KEY', 'B2_ENDPOINT', 'B2_BUCKET'])
    if (!env[k]) throw new Error(`Storage is not configured: missing ${k}`);
  const host = String(env.B2_ENDPOINT).trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const region = env.B2_REGION || /^s3\.([^.]+)\.backblazeb2\.com$/.exec(host)?.[1];
  if (!region) throw new Error('B2_ENDPOINT should look like s3.us-west-004.backblazeb2.com');
  const aws = new AwsClient({ accessKeyId: env.B2_KEY_ID, secretAccessKey: env.B2_APP_KEY, service: 's3', region });
  const url = (key) => `https://${host}/${env.B2_BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`;

  const call = async (method, u, init = {}) => {
    const headers = { 'x-amz-content-sha256': EMPTY_SHA256, ...(init.headers || {}) };
    const r = await aws.fetch(u, { method, ...init, headers });
    if (!r.ok && !(method === 'DELETE' && r.status === 404)) {
      throw new Error(`Storage error ${r.status}: ${(await r.text()).replace(/<[^>]+>/g, ' ').trim().slice(0, 200)}`);
    }
    return r;
  };

  return {
    hashParts: true, // the browser sends each part's SHA-256 so the Worker does not spend CPU hashing
    async create(key, type) {
      const r = await call('POST', url(key) + '?uploads', { headers: { 'content-type': type || 'application/octet-stream' } });
      const id = /<UploadId>([^<]+)<\/UploadId>/.exec(await r.text())?.[1];
      if (!id) throw new Error('Storage did not return an upload id');
      return id;
    },
    async part(key, uploadId, n, body, sha256) {
      if (!/^[0-9a-f]{64}$/.test(sha256 || '')) throw new Error('Missing part checksum');
      const r = await call('PUT', `${url(key)}?partNumber=${n}&uploadId=${encodeURIComponent(uploadId)}`, {
        body,
        headers: { 'x-amz-content-sha256': sha256 },
      });
      const etag = r.headers.get('etag');
      if (!etag) throw new Error('Storage did not return an ETag');
      return etag;
    },
    async complete(key, uploadId, parts) {
      const xml =
        '<CompleteMultipartUpload>' +
        parts.map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`).join('') +
        '</CompleteMultipartUpload>';
      const r = await call('POST', `${url(key)}?uploadId=${encodeURIComponent(uploadId)}`, {
        body: xml,
        headers: { 'content-type': 'application/xml', 'x-amz-content-sha256': await sha256hex(xml) },
      });
      if (/<Error>/.test(await r.text())) throw new Error('Could not finish the upload');
      const head = await call('HEAD', url(key));
      return Number(head.headers.get('content-length'));
    },
    async abort(key, uploadId) {
      await call('DELETE', `${url(key)}?uploadId=${encodeURIComponent(uploadId)}`);
    },
    async remove(key) {
      await call('DELETE', url(key));
    },
    async get(key, range) {
      const headers = { 'x-amz-content-sha256': EMPTY_SHA256 };
      if (range) headers.range = `bytes=${range.offset}-${range.offset + range.length - 1}`;
      const r = await aws.fetch(url(key), { headers });
      return r.ok ? r.body : null;
    },
  };
};

export const storage = (env) => (env.BUCKET ? r2(env) : b2(env));
