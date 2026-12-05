import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { prisma } from '../../lib/prisma.js';
import { FONTE_CONFEZIONI, FONTE_PRINCIPI_ATTIVI, importaAnagraficaFarmaci } from './import.js';
import { invalidaCacheNomi } from './search-index.js';

const MAX_SOURCE_BYTES = 250 * 1024 * 1024;
const sources = [FONTE_CONFEZIONI, FONTE_PRINCIPI_ATTIVI];

async function stage(url: string, path: string, fetchImpl: typeof fetch) {
  const signal = AbortSignal.timeout(180_000);
  const response = await fetchImpl(url, { signal, redirect: 'error' });
  if (!response.ok || !response.body) throw new Error('Sorgente AIFA non disponibile');
  const hash = createHash('sha256');
  let bytes = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      if (bytes > MAX_SOURCE_BYTES) return done(new Error('File AIFA oltre il limite'));
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(path, { mode: 0o600 }), {
    signal,
  });
  if (!bytes) throw new Error('File AIFA vuoto');
  return hash.digest('hex');
}

let refresh: Promise<Awaited<ReturnType<typeof importaAnagraficaFarmaci>>> | undefined;

export function refreshAifaCatalog(fetchImpl: typeof fetch = fetch) {
  refresh ??= (async () => {
    const directory = await mkdtemp(join(tmpdir(), 'clinicos-aifa-'));
    const files = sources.map((_, index) => join(directory, String(index)));
    try {
      const checksums = [];
      for (const [index, url] of sources.entries())
        checksums.push(await stage(url, files[index], fetchImpl));
      const snapshot = 'AIFA SHA256 ' + checksums.join(':');
      const latest = await prisma.farmacoImport.findFirst({
        where: { esito: 'ok' },
        orderBy: { eseguitoIl: 'desc' },
      });
      if (latest?.fonte === snapshot) return { righeLette: 0, righeScritte: 0, durataMs: 0 };
      const result = await importaAnagraficaFarmaci({
        snapshot,
        fetchImpl: async (url) => {
          const index = sources.indexOf(String(url));
          if (index < 0) throw new Error('Sorgente non prevista');
          return new Response(Readable.toWeb(createReadStream(files[index])) as ReadableStream);
        },
      });
      if (result.righeScritte) invalidaCacheNomi();
      return result;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  })().finally(() => {
    refresh = undefined;
  });
  return refresh;
}

export function startNightlyAifaRefresh() {
  let lastDay = '';
  const clock = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  });
  setInterval(() => {
    const parts = clock.formatToParts(new Date());
    const value = (type: string) => parts.find((part) => part.type === type)?.value;
    if (value('hour') !== '03') return;
    const day = [value('year'), value('month'), value('day')].join('-');
    if (day === lastDay) return;
    lastDay = day;
    void refreshAifaCatalog()
      .then(({ righeScritte }) => {
        console.info(righeScritte ? '[aifa] catalogo aggiornato' : '[aifa] catalogo invariato');
      })
      .catch(() =>
        console.error('[aifa] aggiornamento non riuscito; catalogo precedente conservato'),
      );
  }, 60_000).unref();
}
