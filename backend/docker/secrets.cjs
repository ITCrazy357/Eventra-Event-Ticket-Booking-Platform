const { readFileSync } = require('node:fs');

function readSecret(name) {
  const value = readFileSync(process.env[name], 'utf8').replace(/\r?\n$/, '');
  if (!value || /[\r\n\0]/.test(value)) throw new Error(`Invalid secret file for ${name}`);
  return value;
}

if (process.env.DB_PASSWORD_FILE) {
  const database = new URL('postgresql://postgres:5432/eventra');
  database.username = 'eventra';
  database.password = readSecret('DB_PASSWORD_FILE');
  database.pathname = '/' + encodeURIComponent(process.env.POSTGRES_DB || 'eventra');
  process.env.DATABASE_URL = database.toString();
}

for (const name of ['AUTH_JWT_SECRET', 'TICKET_QR_SECRET', 'METRICS_TOKEN']) {
  if (process.env[`${name}_FILE`]) process.env[name] = readSecret(`${name}_FILE`);
}
