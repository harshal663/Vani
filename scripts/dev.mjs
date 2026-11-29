// purpose: Start local Vani API Worker, doctor Next.js console, and patient Next.js PWA together.
import { spawn } from "node:child_process";

const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function startApp(label, args) {
  const child = spawn(pnpmCmd, args, {
    stdio: ["inherit", "pipe", "pipe"],
    env: process.env,
  });

  const prefix = `[${label}] `;
  child.stdout.on("data", (chunk) => {
    for (const line of chunk.toString().split("\n")) {
      if (line.length > 0) process.stdout.write(`${prefix}${line}\n`);
    }
  });
  child.stderr.on("data", (chunk) => {
    for (const line of chunk.toString().split("\n")) {
      if (line.length > 0) process.stderr.write(`${prefix}${line}\n`);
    }
  });

  return child;
}

const processes = [
  startApp("api :8787", ["--filter", "@vani/api", "dev"]),
  startApp("doctor :3000", ["--filter", "@vani/doctor", "dev"]),
  startApp("patient :5173", ["--filter", "@vani/patient", "dev"]),
];

function shutdown(signal) {
  for (const child of processes) child.kill(signal);
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

for (const child of processes) {
  child.on("exit", (code) => {
    if (code && code !== 0) {
      for (const peer of processes) {
        if (peer !== child) peer.kill("SIGTERM");
      }
      process.exit(code);
    }
  });
}
