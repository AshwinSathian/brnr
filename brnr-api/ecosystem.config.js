module.exports = {
  apps: [
    {
      name: 'brnr-api',
      script: 'dist/main.js',
      cwd: '/Users/ashwinsathian/Documents/Personal/brnr/brnr-api',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      restart_delay: 3000,
      exp_backoff_restart_delay: 100,
      env: {
        NODE_ENV: 'production',
      },
      out_file: '/Users/ashwinsathian/.brnr/logs/brnr-api.out.log',
      error_file: '/Users/ashwinsathian/.brnr/logs/brnr-api.err.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
    },
  ],
};
