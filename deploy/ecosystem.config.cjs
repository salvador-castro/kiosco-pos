// pm2: `pm2 startOrReload deploy/ecosystem.config.cjs` (lo hace deploy.sh).
const path = require('node:path')

module.exports = {
  apps: [
    {
      name: 'kiosco-web',
      cwd: path.join(__dirname, '..', 'apps', 'web'),
      script: 'node_modules/next/dist/bin/next',
      // Only reachable through nginx.
      args: 'start -H 127.0.0.1 -p 3010',
      env: { NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' },
      max_memory_restart: '500M',
      time: true,
    },
  ],
}
