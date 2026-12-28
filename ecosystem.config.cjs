const path = require('path');

module.exports = {
  apps: [
    {
      name: 'home-deck',
      cwd: path.join(__dirname, 'backend'),
      script: path.join(__dirname, 'backend/.venv/bin/uvicorn'),
      args: 'app.main:app --host 127.0.0.1 --port 7576 --proxy-headers',
      interpreter: 'none',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '250M',
    },
  ],
};
