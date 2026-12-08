import { execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const nextCli = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const playwrightCli = fileURLToPath(
  new URL("../node_modules/@playwright/test/cli.js", import.meta.url),
);
const serverUrl = "http://localhost:3000/login";
const serverPort = 3000;
const testEnv = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "test-publishable-key",
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
};

const portInUse = await fetch(serverUrl, { signal: AbortSignal.timeout(1_000) }).then(
  () => true,
  () => false,
);
if (portInUse)
  throw new Error(
    "Port 3000 is already in use. Stop the existing server before running E2E tests.",
  );

const server = spawn(process.execPath, [nextCli, "start", "--port", String(serverPort)], {
  env: testEnv,
  stdio: "inherit",
  detached: process.platform !== "win32",
});

async function waitForServer() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null)
      throw new Error("Next.js exited before the E2E server became ready.");
    try {
      const response = await fetch(serverUrl);
      if (response.ok) return;
    } catch {
      // The development server is still starting.
    }
    await delay(500);
  }
  throw new Error("Timed out waiting for the Next.js E2E server.");
}

async function stopServer() {
  if (process.platform === "win32") {
    const output = execFileSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8" });
    const portPids = output
      .split(/\r?\n/)
      .filter((line) => new RegExp(`:${serverPort}\\s`).test(line) && line.includes("LISTENING"))
      .map((line) => Number(line.trim().split(/\s+/).at(-1)))
      .filter(Number.isInteger);
    const pids = new Set([server.pid, ...portPids].filter((pid) => Number.isInteger(pid)));
    for (const pid of pids) {
      try {
        process.kill(pid);
      } catch {
        // The process may already have exited with the test runner.
      }
    }
    await Promise.race([new Promise((resolve) => server.once("exit", resolve)), delay(2_000)]);
    return;
  }

  if (server.exitCode === null) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      server.kill("SIGTERM");
    }
    await Promise.race([new Promise((resolve) => server.once("exit", resolve)), delay(5_000)]);
  }
  if (server.exitCode === null) {
    try {
      process.kill(-server.pid, "SIGKILL");
    } catch {
      server.kill("SIGKILL");
    }
  }
}

try {
  await waitForServer();
  const tests = spawn(process.execPath, [playwrightCli, "test", ...process.argv.slice(2)], {
    env: testEnv,
    stdio: "inherit",
  });
  const exitCode = await new Promise((resolve, reject) => {
    tests.once("error", reject);
    tests.once("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
  process.exitCode = exitCode;
} catch (error) {
  console.error(error instanceof Error ? error.message : "E2E run failed.");
  process.exitCode = 1;
} finally {
  await stopServer();
}
