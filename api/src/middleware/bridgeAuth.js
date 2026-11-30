/**
 * SunnyBridge App <-> CRM 服务间 HMAC-SHA256 鉴权中间件
 */
import { error } from '../utils/response.js';

const EXPECTED_CLIENT = 'sunnybridge-app';
const MAX_CLOCK_SKEW_SECONDS = 300;
const encoder = new TextEncoder();

function bufferToHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function hexToBytes(hex) {
  const normalized = hex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized)) {
    return null;
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function unauthorized(c, message) {
  return c.json(error('UNAUTHORIZED', message), 401);
}

/**
 * 校验服务间签名请求头：
 * - X-Bridge-Client: sunnybridge-app
 * - X-Bridge-Timestamp: Unix 秒（与服务器时间差 <= 300 秒）
 * - X-Bridge-Signature: HMAC-SHA256(secret, METHOD + "\n" + PATH + "\n" + TIMESTAMP + "\n" + BODY_SHA256_HEX)
 */
export const bridgeAuth = async (c, next) => {
  const secret = c.env?.BRIDGE_SHARED_SECRET;
  if (!secret || typeof secret !== 'string') {
    return unauthorized(c, '服务间鉴权未配置');
  }

  const client = c.req.header('X-Bridge-Client');
  if (client !== EXPECTED_CLIENT) {
    return unauthorized(c, '无效的 Bridge 客户端标识');
  }

  const timestampRaw = c.req.header('X-Bridge-Timestamp');
  if (!timestampRaw || !/^\d+$/.test(timestampRaw.trim())) {
    return unauthorized(c, '无效的时间戳格式');
  }

  const timestampSec = Number(timestampRaw.trim());
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(timestampSec) || Math.abs(nowSec - timestampSec) > MAX_CLOCK_SKEW_SECONDS) {
    return unauthorized(c, '请求时间戳已过期或偏差过大');
  }

  const signatureHeader = c.req.header('X-Bridge-Signature');
  if (!signatureHeader) {
    return unauthorized(c, '缺少请求签名');
  }

  const signatureBytes = hexToBytes(signatureHeader);
  if (!signatureBytes) {
    return unauthorized(c, '请求签名格式无效');
  }

  const method = c.req.method.toUpperCase();
  const path = new URL(c.req.url).pathname;

  let bodyBuffer;
  if (method === 'GET' || method === 'HEAD' || !c.req.raw?.body) {
    bodyBuffer = new Uint8Array(0);
  } else {
    bodyBuffer = await c.req.raw.clone().arrayBuffer();
  }

  const bodyDigest = await crypto.subtle.digest('SHA-256', bodyBuffer);
  const bodySha256Hex = bufferToHex(bodyDigest);
  const signingPayload = `${method}\n${path}\n${timestampRaw.trim()}\n${bodySha256Hex}`;

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const isValid = await crypto.subtle.verify(
    'HMAC',
    cryptoKey,
    signatureBytes,
    encoder.encode(signingPayload)
  );

  if (!isValid) {
    return unauthorized(c, '请求签名校验失败');
  }

  c.set('bridgeClient', client);
  await next();
};
