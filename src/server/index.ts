import { readFileSync } from "node:fs";

import { createMessengerApp } from "./app.js";

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? "0.0.0.0";
const httpsKeyPath = process.env.HTTPS_KEY_PATH;
const httpsCertPath = process.env.HTTPS_CERT_PATH;
const useHttps = Boolean(httpsKeyPath && httpsCertPath);

const { app } = await createMessengerApp({
  https:
    useHttps && httpsKeyPath && httpsCertPath
      ? {
          key: readFileSync(httpsKeyPath),
          cert: readFileSync(httpsCertPath)
        }
      : undefined
});

try {
  await app.listen({ port, host });
  console.log(`Messenger server is running on ${useHttps ? "https" : "http"}://${host}:${port}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
