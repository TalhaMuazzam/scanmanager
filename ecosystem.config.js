module.exports = {
  apps: [
    {
      name: 'scanmanager-api',
      script: 'server.js',
      cwd: 'C:/React2',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 3001
      }
    }
  ]
};
