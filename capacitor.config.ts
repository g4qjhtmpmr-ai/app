import type { CapacitorConfig } from "@capacitor/cli";

const remoteServerUrl = process.env.CAP_SERVER_URL?.trim();

const config: CapacitorConfig = {
  appId: "com.cocoon.family",
  appName: "Cocoon",
  webDir: "dist/client",
  bundledWebRuntime: false,
  plugins: {
    PushNotifications: {
      presentationOptions: ["badge", "sound", "banner", "list"]
    }
  },
  server: remoteServerUrl
    ? {
        url: remoteServerUrl,
        cleartext: remoteServerUrl.startsWith("http://"),
        androidScheme: remoteServerUrl.startsWith("http://") ? "http" : "https"
      }
    : {
        androidScheme: "https"
      }
};

export default config;
