import { spawn } from "node:child_process";

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

function startApp(label, appDir) {
  const child = spawn(npmCmd, ["--prefix", appDir, "run", "dev"], {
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

const doctor = startApp("doctor :3000", "apps/doctor");
const patient = startApp("patient :5173", "apps/patient");

function shutdown(signal) {
  doctor.kill(signal);
  patient.kill(signal);
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

doctor.on("exit", (code) => {
  if (code && code !== 0) {
    patient.kill("SIGTERM");
    process.exit(code);
  }
});

patient.on("exit", (code) => {
  if (code && code !== 0) {
    doctor.kill("SIGTERM");
    process.exit(code);
  }
});
