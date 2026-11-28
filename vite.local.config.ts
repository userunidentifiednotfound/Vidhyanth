// Local-only override used to preview the app in this VM. Not part of the app:
// it lets Vite accept the preview proxy's Host header without hardcoding it in
// the tracked vite.config.ts.
import { mergeConfig } from "vite";
import baseConfig from "./vite.config";

const allowedHosts = (process.env.VITE_ALLOWED_HOSTS ?? "")
  .split(",")
  .map((host) => host.trim())
  .filter(Boolean);

export default mergeConfig(baseConfig, { server: { allowedHosts } });
