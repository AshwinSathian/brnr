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
        ALLOWED_ORIGIN: 'https://brnr.ashwinsathian.com,http://localhost:4174,http://localhost:5173',
        ALLOWED_WS_ORIGIN: 'https://brnr.ashwinsathian.com,http://localhost:4174,http://localhost:5173',
      },

      out_file: '/Users/ashwinsathian/.brnr/logs/brnr-api.out.log',
      error_file: '/Users/ashwinsathian/.brnr/logs/brnr-api.err.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      time: true,
    },
  ],
};
