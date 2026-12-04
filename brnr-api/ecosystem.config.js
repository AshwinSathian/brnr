module.exports = {
  apps: [
    {
      name: 'brnr-api',
      script: 'dist/main.js',
      cwd: '/Users/ashwinsathian/Documents/Personal/brnr/brnr-api',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,

      restart_delay: 3000,
      exp_backoff_restart_delay: 100,
      min_uptime: '10s',
      max_restarts: 15,
      max_memory_restart: '512M',
      kill_timeout: 5000,

      env: {
        NODE_ENV: 'production',
        PORT: '3000',
        // The app's one origin; brnr. is the brand site (docs/plans/brand-site).
        ALLOWED_ORIGIN: 'https://chat.brnr.ashwinsathian.com',
        ALLOWED_WS_ORIGIN: 'https://chat.brnr.ashwinsathian.com',
      },

      out_file: '/Users/ashwinsathian/.brnr/logs/brnr-api.out.log',
      error_file: '/Users/ashwinsathian/.brnr/logs/brnr-api.err.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      time: true,
    },
  ],
};
