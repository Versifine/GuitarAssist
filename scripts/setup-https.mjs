import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const CERTS_DIR = path.join(ROOT, '.certs');

export function getLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const iface of Object.values(nets)) {
    if (!iface) continue;
    for (const addr of iface) {
      if (addr.family === 'IPv4' && !addr.internal && !addr.address.startsWith('198.18.')) {
        ips.push(addr.address);
      }
    }
  }
  return ips;
}

export function ensureHttpsCerts() {
  fs.mkdirSync(CERTS_DIR, { recursive: true });
  const keyPath = path.join(CERTS_DIR, 'server.key');
  const crtPath = path.join(CERTS_DIR, 'server.crt');
  const confPath = path.join(CERTS_DIR, 'openssl.cnf');

  const lanIps = getLanIps();
  const sanEntries = ['DNS:localhost', 'IP:127.0.0.1', ...lanIps.map((ip) => `IP:${ip}`)];

  const cnf = `[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn
x509_extensions = v3_req

[dn]
CN = GuitarAssist Local

[v3_req]
subjectAltName = ${sanEntries.join(',')}
`;

  fs.writeFileSync(confPath, cnf, 'utf8');
  execSync(
    `openssl req -x509 -nodes -days 825 -newkey rsa:2048 -keyout "${keyPath}" -out "${crtPath}" -config "${confPath}"`,
    { stdio: 'pipe' }
  );

  return { keyPath, crtPath, lanIps };
}

if (process.argv[1] === __filename) {
  try {
    const res = ensureHttpsCerts();
    console.log('✅ Local HTTPS certificate generated successfully:');
    console.log(`   Key:  ${res.keyPath}`);
    console.log(`   Cert: ${res.crtPath}`);
    console.log(`   SANs: localhost, 127.0.0.1${res.lanIps.length ? ', ' + res.lanIps.join(', ') : ''}`);
  } catch (err) {
    console.error('❌ Failed to generate HTTPS certs (requires openssl):', err.message);
    process.exit(1);
  }
}
