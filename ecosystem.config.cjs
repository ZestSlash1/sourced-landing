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
    {
      // Autonomous Outreach & Social Media Team (lib/outreach). Isolated from the
      // pipeline worker so a slow LLM or social API can't stall ingestion.
      name: "sourced-outreach-worker",
      script: "./node_modules/tsx/dist/cli.mjs",
      args: "scripts/outreach-worker.ts",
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
