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

// Cada espacio antepone un prefijo a sus claves, para que los paneles no se pisen los datos.
export function espacio(PREFIX) {
  const k = (key) => PREFIX + key;
  return {
    async get(key) {
      check();
      if (redis) return await redis.get(k(key));
      const v = mem.get(k(key));
      return v === undefined ? null : JSON.parse(v);
    },
    async set(key, value) {
      check();
      if (redis) { await redis.set(k(key), value); return; }
      mem.set(k(key), JSON.stringify(value));
    },
    async del(key) {
      check();
      if (redis) { await redis.del(k(key)); return; }
      mem.delete(k(key));
    },
    // Varias claves en un solo pedido (las que faltan vuelven como null).
    async mget(keys) {
      check();
      if (!keys.length) return [];
      if (redis) return await redis.mget(...keys.map(k));
      return keys.map((x) => (mem.has(k(x)) ? JSON.parse(mem.get(k(x))) : null));
    },
    // Traba con vencimiento: true si se obtuvo, false si la tiene otro pedido.
    async lock(key, seconds) {
      check();
      if (redis) return (await redis.set(k(key), 1, { nx: true, ex: seconds })) === 'OK';
      if (Number(mem.get(k(key)) || 0) > Date.now()) return false;
      mem.set(k(key), String(Date.now() + seconds * 1000));
      return true;
    },
  };
}

// Ingreso Casio y la conexión con Mercado Libre (la comparten los tres paneles).
const CASIO = process.env.KEY_PREFIX ?? 'casio:';
export const { get, set, del, mget, lock } = espacio(CASIO);

// Panel principal y Márgenes. Sin prefijo son las mismas claves que usaba el proyecto Panel-Margenes:
// si la base es la misma, siguen estando el Excel cargado y los productos ignorados.
export const paneles = espacio(CASIO === '' ? 'paneles:' : '');
