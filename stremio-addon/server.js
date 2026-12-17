const http = require('http');
const router = require('./src/router.js');

const PORT = Number(process.env.PORT || 7000);

const server = http.createServer(async (req, res) => {
  try {
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const host = req.headers.host || ('127.0.0.1:' + PORT);
    const fullUrl = proto + '://' + host + (req.url || '/');
    const webReq = new Request(fullUrl, {
      method: req.method,
      headers: req.headers
    });

    const webRes = await router.handleRequest(webReq);
    const resHeaders = {};
    webRes.headers.forEach((val, key) => {
      resHeaders[key] = val;
    });
    res.writeHead(webRes.status, resHeaders);

    if (webRes.body) {
      const ab = await webRes.arrayBuffer();
      res.end(Buffer.from(ab));
    } else {
      res.end();
    }
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ error: err.message || 'Internal Server Error' }));
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`All-in-One-Nuvio Stremio Addon listening at http://127.0.0.1:${PORT}/`);
  console.log(`Full 9-provider manifest (self-hosted): http://127.0.0.1:${PORT}/p/all/manifest.json`);
});
