/**
 * (MS-1) 여러 사이트 Worker — Worker 1개 · R2 버킷 1개 · 예약 작업 1개로 한 사람의 사이트 여러 개를 운영한다.
 * ------------------------------------------------------------
 * 켜기: wrangler.toml [vars] AML_MULTI = "1"
 *
 * 사이트 구분
 *   - 주소: https://{worker}.{계정}.workers.dev/s/{이름}/...   ← 사이트마다 다른 "공식 주소"(aimusiclist 에 등록되는 주소)
 *           방문자는 {아이디}.aimusiclist.com 으로 보고(중계 Worker 가 이 주소에서 받아 보여 줌), 음원·그림은 이 주소에서 바로 받는다.
 *   - 같은 workers.dev 주소를 직접 열면(앞에 /s/{이름} 없이) 쿠키 aml_site 로 고른 사이트 — 주인이 여러 사이트를 한 곳에서 관리할 때.
 *   - R2: 사이트마다 s/{이름}/ 아래(meta/db.json, audio/{id} …) — 사이트 코드는 SiteBucket 이 감싸서 예전과 같은 키를 쓴다.
 *         계정 전체가 같이 쓰는 것(주인 로그인 meta/admin.json · 사용량 · 확장 항목 · AI 도구 목록)은 감싸지 않는다.
 *   - 목록: _sites/index.json  {v:1, sites:{이름:{t:만든 시각, title}}}
 *   - 예약 작업이 할 일이 있는 사이트: _todo/{이름} (사이트가 todo 표시를 쓸 때 함께 씀) — cron 은 목록 1번만 본다.
 */
export const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const isMulti = (env) => String(env.AML_MULTI || '') === '1';

const SHARED = new Set(['meta/admin.json', 'meta/usage.json', 'meta/fields.json', 'meta/fields_check', 'meta/ai-tools.json']);
const SHARED_PREFIX = ['meta/login_fail/'];
const TODO = new Set(['meta/ping_pending', 'meta/todo_register', 'meta/todo_commit', 'meta/todo_albumpub']);
export const TODO_KEYS = [...TODO];
export const REG_KEY = '_sites/index.json';

// 사이트 코드가 쓰는 R2 바인딩과 같은 모양(get·head·put·delete·list·multipart)
export class SiteBucket {
  constructor(bucket, site) { this.b = bucket; this.site = site; this.p = 's/' + site + '/'; }
  k(key) { key = String(key); return SHARED.has(key) || SHARED_PREFIX.some((x) => key.startsWith(x)) ? key : this.p + key; }
  head(key) { return this.b.head(this.k(key)); }
  get(key, o) { return o === undefined ? this.b.get(this.k(key)) : this.b.get(this.k(key), o); }
  async put(key, v, o) {
    const r = await (o === undefined ? this.b.put(this.k(key), v) : this.b.put(this.k(key), v, o));
    if (r && TODO.has(String(key))) await this.b.put('_todo/' + this.site, '1').catch(() => {});
    return r;
  }
  delete(keys) { return this.b.delete(Array.isArray(keys) ? keys.map((x) => this.k(x)) : this.k(keys)); }
  async list(o = {}) {
    const r = await this.b.list({ ...o, prefix: this.p + (o.prefix || '') });
    const cut = (x) => x.slice(this.p.length);
    return {
      ...r,
      objects: (r.objects || []).map((x) => ({ key: cut(x.key), size: x.size, etag: x.etag, httpEtag: x.httpEtag, uploaded: x.uploaded, httpMetadata: x.httpMetadata, customMetadata: x.customMetadata })),
      delimitedPrefixes: (r.delimitedPrefixes || []).map(cut),
    };
  }
  createMultipartUpload(key, o) { return this.b.createMultipartUpload(this.k(key), o); }
  resumeMultipartUpload(key, id) { return this.b.resumeMultipartUpload(this.k(key), id); }
}
const BUCKETS = new Map();
export function siteBucket(env, site) {
  let b = BUCKETS.get(site);
  if (!b || b.b !== env.BUCKET) { b = new SiteBucket(env.BUCKET, site); BUCKETS.set(site, b); if (BUCKETS.size > 2000) BUCKETS.delete(BUCKETS.keys().next().value); }
  return b;
}

// 사이트 하나의 env: 버킷 감싸개 + 공식 주소 + 통계 색인 + 예약 작업 분 정하는 씨앗. 옛 방식 설정(AML_SITE_ID 등)은 쓰지 않는다.
export function siteEnv(env, site, base) {
  const e = Object.create(env);
  Object.defineProperties(e, {
    BUCKET: { value: siteBucket(env, site) },
    SITE_URL: { value: base },
    AML_SITE_ID: { value: undefined }, AML_SITE_SECRET: { value: undefined }, AML_ADMIN_TOKEN: { value: undefined },
    AML_STAT_HOST: { value: site + '.aml-multi' },
    AML_SLOT_SEED: { value: 'multi:' + site },
    AML_SITE_NAME: { value: site },
  });
  return e;
}

// ── 사이트 목록 (메모리 30초) ──
let reg = { at: 0, etag: '', data: null };
export async function loadReg(env, fresh) {
  if (!fresh && reg.data && reg.b === env.BUCKET && Date.now() - reg.at < 30000) return reg;
  const o = await env.BUCKET.get(REG_KEY);
  let data = null;
  if (o) { try { data = await o.json(); } catch { data = null; } }
  if (!data || typeof data !== 'object' || !data.sites) data = { v: 1, sites: {} };
  reg = { at: Date.now(), etag: o ? o.etag : '', data, b: env.BUCKET };
  return reg;
}
export async function saveReg(env, data, etag) {
  const opts = { httpMetadata: { contentType: 'application/json' } };
  opts.onlyIf = etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' };
  const r = await env.BUCKET.put(REG_KEY, JSON.stringify(data), opts);
  if (!r) return false;
  reg = { at: Date.now(), etag: r.etag, data, b: env.BUCKET };
  return true;
}
// 사이트 더하기 (이미 있으면 그대로). 동시에 두 요청이 써도 하나만 이긴다 → 3번까지 다시
export async function addSite(env, name, title, origin) {
  for (let i = 0; i < 3; i++) {
    const { data, etag } = await loadReg(env, true);
    if (data.sites[name] && (!origin || data.origin)) return { created: false };
    if (origin && !data.origin) data.origin = origin;   // 이 Worker 주소 (예약 작업이 사이트 공식 주소를 만들 때)
    if (data.sites[name]) { if (await saveReg(env, data, etag)) return { created: false }; continue; }
    data.sites[name] = { t: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), title: String(title || '').slice(0, 100) };
    if (await saveReg(env, data, etag)) return { created: true };
  }
  throw new Error('registry busy');
}

// ── 요청 → 사이트 ──
// 결과: { site, base, url(사이트 코드가 볼 주소), request } 또는 { site: null, url }
export async function resolve(request, env) {
  const url = new URL(request.url);
  const m = url.pathname.match(/^\/s\/([a-z0-9-]{1,40})(\/.*)?$/);
  let site = null, rest = url.pathname, how = '';
  if (m && NAME_RE.test(m[1])) { site = m[1]; rest = m[2] || '/'; how = 'path'; }
  else {
    const c = (request.headers.get('cookie') || '').match(/(?:^|;\s*)aml_site=([a-z0-9-]{1,40})/);
    if (c && NAME_RE.test(c[1])) { site = c[1]; how = 'cookie'; }
  }
  if (site) {
    const { data } = await loadReg(env);
    if (!data.sites[site]) {
      const again = await loadReg(env, true);   // 방금 만든 사이트일 수 있음
      if (!again.data.sites[site]) return { site: null, url, how, missing: site };
    }
  }
  if (!site) return { site: null, url };
  const base = url.origin + '/s/' + site;
  const nu = new URL(url.origin + rest + url.search);
  const h = new Headers(request.headers);
  // 중계 Worker 는 Origin·Referer 를 "공식 주소 + 경로" 로 바꿔 보낸다 → 사이트 코드가 아는 모양(이 Worker 주소)으로
  for (const k of ['origin', 'referer']) {
    const v = h.get(k);
    if (v && v.startsWith(base)) h.set(k, url.origin + (k === 'origin' ? '' : (v.slice(base.length) || '/')));
  }
  const init = { method: request.method, headers: h, redirect: 'manual' };
  if (!['GET', 'HEAD'].includes(request.method)) { init.body = request.body; init.duplex = 'half'; }
  return { site, base, how, url: nu, request: new Request(nu.toString(), init) };
}

// ── 예약 작업 나누기: 할 일이 있는 사이트(_todo/) + 이번 분에 하루 1번 일(통계·소식)을 할 사이트 ──
export async function todoSites(env) {
  const out = [];
  let cursor;
  do {
    const l = await env.BUCKET.list({ prefix: '_todo/', cursor, limit: 1000 });
    for (const o of l.objects || []) out.push(o.key.slice(6));
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  return out;
}

// ── 다른 R2 버킷(옛 meshmelo 사이트 등)에서 파일 가져오기: S3 서명 V4 (본문 없음) ──
const enc = new TextEncoder();
async function hmac(keyBytes, msg) {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, typeof msg === 'string' ? enc.encode(msg) : msg));
}
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function s3get(r2, key) {
  const u = new URL(r2.endpoint);
  const path = '/' + encodeURIComponent(r2.bucket) + '/' + String(key).split('/').map(encodeURIComponent).join('/');
  const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = amzDate.slice(0, 8), region = r2.region || 'auto', hash = 'UNSIGNED-PAYLOAD';
  const h = { host: u.host, 'x-amz-content-sha256': hash, 'x-amz-date': amzDate };
  const signed = Object.keys(h).sort();
  const canon = ['GET', path, '', signed.map((k) => k + ':' + h[k]).join('\n') + '\n', signed.join(';'), hash].join('\n');
  const scope = `${date}/${region}/s3/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amzDate, scope, hex(await crypto.subtle.digest('SHA-256', enc.encode(canon)))].join('\n');
  let k = await hmac(enc.encode('AWS4' + r2.secret), date);
  k = await hmac(k, region); k = await hmac(k, 's3'); k = await hmac(k, 'aws4_request');
  const sig = hex(await hmac(k, sts));
  return fetch(String(r2.endpoint).replace(/\/+$/, '') + path, {
    headers: { 'x-amz-content-sha256': hash, 'x-amz-date': amzDate, authorization: `AWS4-HMAC-SHA256 Credential=${r2.key}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${sig}` },
    redirect: 'manual', cf: { cacheTtl: 0 },
  });
}

// (형 11-17) 다른 계정의 R2 버킷 목록 (S3 ListObjectsV2, 40개씩) — 따로 있던 Worker 사이트(hip2pm 등)를 옮길 때
export async function s3list(r2, token) {
  const u = new URL(r2.endpoint);
  const path = '/' + encodeURIComponent(r2.bucket);
  const q = { 'list-type': '2', 'max-keys': '40' };
  if (token) q['continuation-token'] = token;
  const rfc = (x) => encodeURIComponent(x).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const qs = Object.keys(q).sort().map((k) => rfc(k) + '=' + rfc(q[k])).join('&');
  const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = amzDate.slice(0, 8), region = r2.region || 'auto', hash = 'UNSIGNED-PAYLOAD';
  const h = { host: u.host, 'x-amz-content-sha256': hash, 'x-amz-date': amzDate };
  const signed = Object.keys(h).sort();
  const canon = ['GET', path, qs, signed.map((k) => k + ':' + h[k]).join('\n') + '\n', signed.join(';'), hash].join('\n');
  const scope = `${date}/${region}/s3/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amzDate, scope, hex(await crypto.subtle.digest('SHA-256', enc.encode(canon)))].join('\n');
  let k = await hmac(enc.encode('AWS4' + r2.secret), date);
  k = await hmac(k, region); k = await hmac(k, 's3'); k = await hmac(k, 'aws4_request');
  const sig = hex(await hmac(k, sts));
  const res = await fetch(String(r2.endpoint).replace(/\/+$/, '') + path + '?' + qs, {
    headers: { 'x-amz-content-sha256': hash, 'x-amz-date': amzDate, authorization: `AWS4-HMAC-SHA256 Credential=${r2.key}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${sig}` },
    redirect: 'manual', cf: { cacheTtl: 0 },
  });
  const xml = await res.text();
  if (!res.ok) return { ok: false, status: res.status, keys: [], next: null };
  const un = (x) => x.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  const keys = [...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => un(m[1]));
  const nx = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/) || [])[1] : null;
  return { ok: true, keys, next: nx ? un(nx) : null };
}
