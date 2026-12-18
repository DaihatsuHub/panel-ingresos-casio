// Almacenamiento clave-valor. En Vercel usa Upstash Redis; en tu computadora, si no hay
// credenciales, usa memoria (solo para probar localmente).
import { Redis } from '@upstash/redis';

const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const redis = url && token ? new Redis({ url, token }) : null;
const mem = globalThis.__panelMem || (globalThis.__panelMem = new Map());

export const persistent = Boolean(redis);

// Todas las claves llevan este prefijo, así el panel puede compartir la base de datos del
// Panel de márgenes sin pisar sus datos (el otro panel usa claves sin prefijo).
const PREFIX = process.env.KEY_PREFIX ?? 'casio:';
const k = (key) => PREFIX + key;

function check() {
  if (!redis && process.env.VERCEL) {
    throw new Error('Falta conectar la base de datos Redis (Upstash) al proyecto de Vercel.');
  }
}

export async function get(key) {
  check();
  if (redis) return await redis.get(k(key));
  const v = mem.get(k(key));
  return v === undefined ? null : JSON.parse(v);
}

export async function set(key, value) {
  check();
  if (redis) { await redis.set(k(key), value); return; }
  mem.set(k(key), JSON.stringify(value));
}

export async function del(key) {
  check();
  if (redis) { await redis.del(k(key)); return; }
  mem.delete(k(key));
}
