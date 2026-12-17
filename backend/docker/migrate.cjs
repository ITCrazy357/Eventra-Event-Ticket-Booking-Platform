const { spawnSync } = require('node:child_process');

const migration = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
  stdio: 'inherit',
});
if (migration.status !== 0) {
  process.exitCode = migration.status ?? 1;
} else {
  require('../dist/database/seed.js');
}
