import { spawn } from "node:child_process";
import {readFileSync} from "node:fs";
const version=JSON.parse(readFileSync(new URL("../../package.json",import.meta.url),"utf8")).version;

const port = 4187;
const child = spawn(process.execPath, [new URL("../server.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")], {
  cwd: new URL("../..", import.meta.url),
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"]
});

const waitForPing = async () => {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/__ping`);
      if (response.ok && await response.text() === "ok") return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("Local server did not become ready");
};

try {
  await waitForPing();
  const [page, bundle, styles, branding, mp4Status] = await Promise.all([
    fetch(`http://127.0.0.1:${port}/`),
    fetch(`http://127.0.0.1:${port}/studio-v${version}.js`),
    fetch(`http://127.0.0.1:${port}/app/styles/studio.css`),
    fetch(`http://127.0.0.1:${port}/app/assets/branding/boltworks-logo.png`),
    fetch(`http://127.0.0.1:${port}/api/video/mp4/status`)
  ]);
  const bundleText = await bundle.text();
  if (!(await page.text()).includes(`data-bws-bundle="./studio-v${version}.js`) || !bundleText.includes("matrixWorkspaceOpenBtn")) {
    throw new Error("Local Studio must serve the current Matrix build");
  }
  const mp4StatusJson = await mp4Status.json();
  if (!page.ok || !styles.ok || !branding.ok || !bundle.ok || !bundleText.includes("window.ModelerStudio") || !mp4Status.ok || mp4StatusJson.localServer !== true || mp4StatusJson.available !== true) {
    throw new Error("Local server did not serve the composed canonical application");
  }
  const shutdown = await fetch(`http://127.0.0.1:${port}/__shutdown`);
  if (!shutdown.ok) throw new Error("Local shutdown endpoint failed");
  console.log(`Local server smoke check passed (${bundleText.length} composed bytes).`);
} finally {
  const timeout = setTimeout(() => child.kill(), 3000);
  if (child.exitCode === null) await new Promise(resolve => child.once("exit", resolve));
  clearTimeout(timeout);
}
