import type { NextApiRequest, NextApiResponse } from 'next';
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { Client } from 'pg';
import { getCityAuth } from '@/lib/auth';
import { withCityTenant } from '@/lib/city-tenant';

type Host = HttpServer & { cityIO?: Server };
const sales = new Set(['leads', 'clients', 'work', 'team']);
const admin = new Set(['mydata', 'schedule', 'receipts', 'settings']);

async function identity(cookie: string) {
  if (process.env.CITY_CRM_ENABLED !== 'true') throw Error();
  const session = await getCityAuth().api.getSession({
    headers: new Headers({ cookie }),
    query: { disableCookieCache: true },
  });
  if (!session?.user.twoFactorEnabled) throw Error();
  return withCityTenant(session.user.id, null, 'read', async (_db, org, role) => ({ org, role }));
}
function install(host: Host) {
  const io = (host.cityIO = new Server(host, {
    path: '/api/city/stream',
    serveClient: false,
    maxHttpBufferSize: 4096,
    allowRequest: (req, done) =>
      done(
        null,
        !!req.headers.cookie &&
          (req.headers.origin
            ? req.headers.origin === process.env.BETTER_AUTH_URL
            : req.headers['sec-fetch-site'] === 'same-origin'),
      ),
  }));
  io.use(async (socket, next) => {
    try {
      socket.data = await identity(socket.request.headers.cookie || '');
      next();
    } catch {
      next(Error('Unauthorized'));
    }
  });
  io.on('connection', (socket) => {
    const verify = setInterval(async () => {
      try {
        const updated = await identity(socket.request.headers.cookie || '');
        if (updated.org !== socket.data.org || updated.role !== socket.data.role) socket.disconnect(true);
      } catch {
        socket.disconnect(true);
      }
    }, 60000);
    socket.on('disconnect', () => clearInterval(verify));
  });
  // A dedicated connection is never returned to the RLS transaction pool.
  let stopped = false,
    client: Client | undefined;
  host.once('close', () => {
    stopped = true;
    void client?.end();
  });
  async function listen() {
    if (stopped) return;
    const db = (client = new Client({
      connectionString: process.env.CITY_CRM_DATABASE_URL,
      connectionTimeoutMillis: 5000,
      keepAlive: true,
    }));
    let failed = false;
    function recover() {
      if (stopped || failed) return;
      failed = true;
      void db.end().catch(() => {});
      setTimeout(listen, 3000).unref();
    }
    db.on('error', recover);
    db.on('end', recover);
    db.on('notification', (event) => {
      const [org, topic] = event.payload?.split(':') ?? [];
      if (!org || !topic) return;
      for (const socket of io.sockets.sockets.values()) {
        const { role } = socket.data;
        if (socket.data.org !== org) continue;
        if (
          sales.has(topic) ||
          ['owner', 'admin'].includes(role) ||
          (role === 'finance' && !admin.has(topic))
        )
          socket.emit('change', topic);
      }
    });
    try {
      await db.connect();
      await db.query('LISTEN city_live');
      io.emit('resume');
    } catch {
      recover();
    }
  }
  void listen();
}

export default async function bootstrap(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return res.status(405).end();
  const host = (res.socket as unknown as { server: Host })?.server;
  if (!host) return res.status(503).end();
  if (!host.cityIO) {
    try {
      await identity(req.headers.cookie || '');
    } catch {
      return res.status(403).end();
    }
    if (!host.cityIO) install(host);
  }
  res.status(204).end();
}
