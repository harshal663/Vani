/**
 * Local-only keyless Google Cloud OAuth access token helper for VANI.
 *
 * Obtains a short-lived OAuth 2.0 access token via authorized Google Cloud
 * Application Default Credentials (`gcloud auth application-default print-access-token`)
 * and writes it silently into `.dev.vars` (gitignored, mode 0600) without EVER
 * displaying, logging, or printing the token value.
 *
 * Designed for environments enforcing `iam.disableServiceAccountKeyCreation`.
 * Strictly for local development — NEVER use in production.
 *
 * Usage:
 *   # Check gcloud CLI and ADC availability without modifying .dev.vars:
 *   node scripts/refresh-google-local-token.mjs --check
 *
 *   # Refresh short-lived token silently into .dev.vars:
 *   node scripts/refresh-google-local-token.mjs
 */

import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DEV_VARS_PATH = resolve(process.cwd(), '.dev.vars');
const DEV_VARS_EXAMPLE_PATH = resolve(process.cwd(), '.dev.vars.example');

function upsertEnvLine(content, key, value) {
  const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const line = `${key}="${escaped}"`;
  const regex = new RegExp(`^${key}=.*$`, 'm');
  if (regex.test(content)) {
    return content.replace(regex, line);
  }
  const suffix = content.endsWith('\n') || content.length === 0 ? '' : '\n';
  return `${content}${suffix}${line}\n`;
}

function readEnvValue(content, key) {
  const match = content.match(new RegExp(`^${key}=(.*)$`, 'm'));
  if (!match) return '';
  return match[1].trim().replace(/^["']|["']$/g, '');
}

function runGcloud(args) {
  return execFileSync('gcloud', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15000,
  }).trim();
}

function checkGcloudInstalled() {
  try {
    const versionOut = runGcloud(['--version']);
    const firstLine = versionOut.split(/\r?\n/)[0] || 'gcloud';
    return { installed: true, version: firstLine };
  } catch {
    return { installed: false, version: null };
  }
}

function main() {
  const checkOnly = process.argv.includes('--check');

  const cli = checkGcloudInstalled();
  if (!cli.installed) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: 'GCLOUD_CLI_NOT_FOUND',
          message:
            'Google Cloud CLI (`gcloud`) is not installed or not on PATH. Install Google Cloud SDK, then run `gcloud auth application-default login`.',
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  let activeProject = '';
  try {
    activeProject = runGcloud(['config', 'get-value', 'project']);
    if (activeProject === '(unset)') activeProject = '';
  } catch {
    activeProject = '';
  }

  if (checkOnly) {
    let adcReady = false;
    try {
      const token = runGcloud(['auth', 'application-default', 'print-access-token']);
      adcReady = token.length > 20;
    } catch {
      adcReady = false;
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: 'CHECK_ONLY',
          gcloudInstalled: true,
          gcloudVersion: cli.version,
          adcTokenAvailable: adcReady,
          configuredProject: activeProject || null,
          devVarsPresent: existsSync(DEV_VARS_PATH),
          note: adcReady
            ? 'ADC is authorized. Run `node scripts/refresh-google-local-token.mjs` to silently write a short-lived token to .dev.vars.'
            : 'Run `gcloud auth application-default login` and `gcloud auth application-default set-quota-project <PROJECT_ID>` first.',
        },
        null,
        2
      )
    );
    process.exit(adcReady ? 0 : 1);
  }

  if (!existsSync(DEV_VARS_PATH)) {
    if (existsSync(DEV_VARS_EXAMPLE_PATH)) {
      copyFileSync(DEV_VARS_EXAMPLE_PATH, DEV_VARS_PATH);
    } else {
      writeFileSync(DEV_VARS_PATH, '', { mode: 0o600 });
    }
  }

  let envContent = readFileSync(DEV_VARS_PATH, 'utf8');
  const currentEnv = readEnvValue(envContent, 'ENVIRONMENT').toLowerCase();
  if (currentEnv === 'production') {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: 'PRODUCTION_FORBIDDEN',
          message:
            'Refusing to write local_access_token credentials when ENVIRONMENT="production".',
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  let accessToken;
  try {
    accessToken = runGcloud(['auth', 'application-default', 'print-access-token']);
  } catch {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: 'ADC_NOT_AUTHORIZED',
          message:
            'Could not obtain an Application Default Credentials access token. Run `gcloud auth application-default login` and `gcloud auth application-default set-quota-project <PROJECT_ID>`, then re-run this helper.',
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  if (!accessToken || accessToken.length < 20) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: 'INVALID_ADC_TOKEN',
          message: 'Received empty or unexpectedly short token from gcloud ADC.',
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  // Google ADC OAuth access tokens typically expire in 60 minutes; set a conservative 55-minute local expiry marker
  const expiresAtIso = new Date(Date.now() + 55 * 60 * 1000).toISOString();

  envContent = upsertEnvLine(envContent, 'GOOGLE_AUTH_MODE', 'local_access_token');
  envContent = upsertEnvLine(envContent, 'GOOGLE_ACCESS_TOKEN', accessToken);
  envContent = upsertEnvLine(envContent, 'GOOGLE_ACCESS_TOKEN_EXPIRES_AT', expiresAtIso);

  const existingProject = readEnvValue(envContent, 'GOOGLE_CLOUD_PROJECT_ID');
  if (!existingProject && activeProject) {
    envContent = upsertEnvLine(envContent, 'GOOGLE_CLOUD_PROJECT_ID', activeProject);
  }

  writeFileSync(DEV_VARS_PATH, envContent, { mode: 0o600 });
  try {
    chmodSync(DEV_VARS_PATH, 0o600);
  } catch {
    // Ignore chmod issues on non-POSIX filesystems
  }

  // NEVER print or log the token value or prefix!
  console.log(
    JSON.stringify(
      {
        ok: true,
        updatedFile: '.dev.vars',
        googleAuthMode: 'local_access_token',
        tokenStoredSilently: true,
        tokenLengthChars: accessToken.length,
        estimatedExpiresAt: expiresAtIso,
        googleCloudProjectId: existingProject || activeProject || '(set GOOGLE_CLOUD_PROJECT_ID in .dev.vars)',
        nextStep:
          'Restart `npm run dev` if Wrangler did not auto-reload .dev.vars. Re-run this script whenever the short-lived token expires (~55 min).',
      },
      null,
      2
    )
  );
}

main();
