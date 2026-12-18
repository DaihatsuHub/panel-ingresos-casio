// Almacenamiento clave-valor. En Vercel usa Upstash Redis; en tu computadora, si no hay
// credenciales, usa memoria (solo para probar localmente).
import { Redis } from '@upstash/redis';

const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const redis = url && token ? new Redis({ url, token }) : null;
const mem = globalThis.__panelMem || (globalThis.__panelMem = new Map());

export const persistent = Boolean(redis);

function check() {
  if (!redis && process.env.VERCEL) {
    throw new Error('Falta conectar la base de datos Redis (Upstash) al proyecto de Vercel.');
  }
}

export async function get(key) {
  check();
  if (redis) return await redis.get(key);
  const v = mem.get(key);
  return v === undefined ? null : JSON.parse(v);
}

export async function set(key, value) {
  check();
  if (redis) { await redis.set(key, value); return; }
  mem.set(key, JSON.stringify(value));
}

export async function del(key) {
  check();
  if (redis) { await redis.del(key); return; }
  mem.delete(key);
}
