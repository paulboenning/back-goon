"""Local dev server for the game that never lets the browser cache files,
so changes show up on a normal reload.  Usage:  python3 tools/serve.py [port]  (default 8090)"""
import http.server
import os
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


if __name__ == '__main__':
    print(f'Backrooms: Low Battery -> http://localhost:{PORT}')
    http.server.ThreadingHTTPServer(('', PORT), NoCacheHandler).serve_forever()
