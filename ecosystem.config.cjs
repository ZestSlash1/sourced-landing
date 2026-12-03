module.exports = {
  apps: [
    {
      name: "sourced-falcon-worker",
      script: "./node_modules/tsx/dist/cli.mjs",
      args: "scripts/pipeline-worker.ts",
      cwd: __dirname,
      autorestart: true,
      watch: false,
      max_memory_restart: "1G",
      env: {
        NODE_ENV: "production",
      },
    },
  ],
};
