const path = require("path");
const HOME = process.env.HOME || require("os").homedir();
const NODE_VERSION = require("fs").readFileSync(path.resolve(__dirname, "../.nvmrc"), "utf8").trim();
const NODE_BIN = `${HOME}/.nvm/versions/node/v${NODE_VERSION}/bin`;

module.exports = {
  apps: [
    {
      name: "brnr-web",
      script: `${NODE_BIN}/serve`,
      interpreter: "none",
      args: "dist -p 4174 -s --no-clipboard",
      cwd: path.resolve(__dirname),

      autorestart: true,
      watch: false,
      restart_delay: 2000,
      exp_backoff_restart_delay: 100,
      min_uptime: "10s",
      max_restarts: 15,
      max_memory_restart: "256M",
      kill_timeout: 3000,

      env: {
        NODE_ENV: "production",
      },

      out_file: `${HOME}/.brnr/logs/brnr-web.out.log`,
      error_file: `${HOME}/.brnr/logs/brnr-web.err.log`,
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      merge_logs: true,
      time: true,
    },
  ],
};
