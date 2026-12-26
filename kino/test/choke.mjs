// A slow line for the test bench: all the host sends its watchers goes
// through here, sharing one upload of KBPS kilobits a second.
//   KBPS=6000 node test/choke.mjs      then open the pages with &choke=1
// GET /map?port=<host's port>&ip=<its address> gives a port to reach it by;
// GET /set?kbps=<n> changes the speed.
import dgram from 'node:dgram';
import http from 'node:http';

let kbps = Number(process.env.KBPS ?? 6000);
const queue = [];
let queued = 0;
let budget = 0;
let last = performance.now();
setInterval(() => {
  const now = performance.now();
  budget = Math.min(budget + ((now - last) * kbps) / 8, (kbps / 8) * 30);
  last = now;
  while (queue.length && budget > 0) {
    const { data, send } = queue.shift();
    budget -= data.length;
    queued -= data.length;
    send(data);
  }
}, 2);

const map = (ip, port) =>
  new Promise((resolve) => {
    const out = dgram.createSocket('udp4'); // the watcher talks to this
    const back = dgram.createSocket('udp4'); // and this talks to the host
    let watcher = null;
    out.on('message', (m, from) => {
      watcher = from;
      back.send(m, port, ip);
    });
    back.on('message', (data) => {
      // a home router's buffer: a quarter second, then it drops
      if (!watcher || queued + data.length > (kbps / 8) * 250) return;
      queue.push({ data, send: (d) => out.send(d, watcher.port, watcher.address) });
      queued += data.length;
    });
    back.bind(0);
    out.bind(0, () => resolve(out.address().port));
  });

http
  .createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('access-control-allow-origin', '*');
    if (u.pathname === '/set') kbps = Number(u.searchParams.get('kbps'));
    res.end(u.pathname === '/map' ? String(await map(u.searchParams.get('ip'), Number(u.searchParams.get('port')))) : String(kbps));
  })
  .listen(9600, '127.0.0.1');
