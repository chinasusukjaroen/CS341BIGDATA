import { app } from './app.js';
import { s3, stepFunctions } from './config/aws.js';
import { env, warnAboutAwsConfig } from './config/env.js';

warnAboutAwsConfig();

const server = app.listen(env.port, '127.0.0.1', () => {
  console.info(`PM2.5 Backend listening on http://localhost:${env.port} (${env.nodeEnv})`);
});

server.on('error', (error) => {
  console.error(`Unable to listen on port ${env.port} (${error.code}).`);
  process.exitCode = 1;
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;

  const timeout = setTimeout(() => server.closeAllConnections(), 5000);
  timeout.unref();
  server.close((error) => {
    clearTimeout(timeout);
    s3.destroy();
    stepFunctions.destroy();
    if (error) process.exitCode = 1;
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
