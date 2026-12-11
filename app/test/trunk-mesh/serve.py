#!/usr/bin/env python3
"""Serve the harness same-origin with a ship: /harness/* from disk, all
else proxied to the ship's Eyre (SSE streamed). Usage:
    serve.py <listen-port> <ship-port> <harness-dir>
"""
import http.client, http.server, os, sys, socketserver

LISTEN, SHIP, DIR = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
HOP = {'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade',
       'proxy-authorization', 'proxy-authenticate', 'content-length'}


class H(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *a):
        pass

    def _static(self):
        path = os.path.join(DIR, self.path.split('?')[0][len('/harness/'):] or 'index.html')
        if not os.path.isfile(path):
            self.send_error(404)
            return
        body = open(path, 'rb').read()
        ctype = 'text/html' if path.endswith('.html') else 'application/javascript'
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _proxy(self):
        n = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(n) if n else None
        c = http.client.HTTPConnection('127.0.0.1', SHIP, timeout=600)
        hdrs = {k: v for k, v in self.headers.items() if k.lower() not in HOP and k.lower() != 'host'}
        c.request(self.command, self.path, body=body, headers=hdrs)
        r = c.getresponse()
        self.send_response(r.status)
        stream = 'text/event-stream' in (r.getheader('Content-Type') or '')
        for k, v in r.getheaders():
            if k.lower() not in HOP:
                self.send_header(k, v)
        if stream:
            self.send_header('Transfer-Encoding', 'chunked')
            self.end_headers()
            while True:
                chunk = r.read1(65536) if hasattr(r, 'read1') else r.read(1)
                if not chunk:
                    break
                self.wfile.write(b'%x\r\n%s\r\n' % (len(chunk), chunk))
                self.wfile.flush()
            self.wfile.write(b'0\r\n\r\n')
        else:
            data = r.read()
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    def _go(self):
        if self.path.startswith('/harness/'):
            return self._static()
        return self._proxy()

    do_GET = do_POST = do_PUT = do_DELETE = _go


class S(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


S(('127.0.0.1', LISTEN), H).serve_forever()
