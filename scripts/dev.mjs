import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_NODE_MAJOR = 22;
const MIN_NODE_MINOR = 13;
const MIN_NODE_PATCH = 0;

function assertSupportedNodeVersion(nodeVersion = process.versions.node) {
  const normalized = String(nodeVersion).replace(/^v/, '');
  const [majorStr = '0', minorStr = '0', patchStr = '0'] = normalized.split('.');
  const major = Number.parseInt(majorStr, 10);
  const minor = Number.parseInt(minorStr, 10);
  const patch = Number.parseInt(patchStr, 10);

  const isSupported =
    major > MIN_NODE_MAJOR ||
    (major === MIN_NODE_MAJOR &&
      (minor > MIN_NODE_MINOR ||
        (minor === MIN_NODE_MINOR && patch >= MIN_NODE_PATCH)));

  if (!isSupported) {
    console.error(
      `SplitWiser requires Node.js >=22.13.0 (built-in node:sqlite). Detected Node.js v${normalized}. Please upgrade Node.js to 22.13.0 or newer.`,
    );
    process.exit(1);
  }
}

assertSupportedNodeVersion();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const useColor = Boolean(process.stdout.isTTY);

const COLORS = {
  reset: useColor ? '\x1b[0m' : '',
  cyan: useColor ? '\x1b[36m' : '',
  magenta: useColor ? '\x1b[35m' : '',
  bold: useColor ? '\x1b[1m' : '',
};

function spawnNpm(args, options = {}) {
  return spawn('npm', args, {
    cwd: repoRoot,
    shell: isWin,
    env: process.env,
    ...options,
  });
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) {
    return;
  }

  if (isWin) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
    });
  } else {
    try {
      child.kill('SIGTERM');
    } catch {
      // Process already exited
    }
  }
}

function pipePrefixed(stream, target, prefix) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      target.write(`${prefix} ${buffer}\n`);
      buffer = '';
    }
  });
}

console.log(`${COLORS.bold}[splitwiser] Building @splitwiser/shared...${COLORS.reset}`);
const sharedBuild = spawnSync('npm', ['run', 'build', '--workspace=@splitwiser/shared'], {
  cwd: repoRoot,
  shell: isWin,
  stdio: 'inherit',
  env: process.env,
});

if (sharedBuild.error) {
  console.error('[splitwiser] Failed to run shared build:', sharedBuild.error);
  process.exit(1);
}
if ((sharedBuild.status ?? 1) !== 0) {
  console.error(`[splitwiser] @splitwiser/shared build exited with code ${sharedBuild.status}`);
  process.exit(sharedBuild.status ?? 1);
}

console.log('');
console.log(`${COLORS.bold}SplitWiser Dev Launcher${COLORS.reset}`);
console.log(`  API : http://localhost:3001/api`);
console.log(`  Web : http://localhost:5173`);
console.log('');

const children = [];
let shuttingDown = false;

function shutdown(exitCode) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  for (const child of children) {
    killProcessTree(child);
  }
  process.exit(exitCode);
}

function startService(name, scriptName, color) {
  const prefix = `${color}[${name}]${COLORS.reset}`;
  const child = spawnNpm(['run', scriptName], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);

  if (child.stdout) {
    pipePrefixed(child.stdout, process.stdout, prefix);
  }
  if (child.stderr) {
    pipePrefixed(child.stderr, process.stderr, prefix);
  }

  child.on('error', (err) => {
    console.error(`${prefix} Failed to start: ${err.message}`);
    shutdown(1);
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) {
      return;
    }
    const reason = signal ? `signal ${signal}` : `code ${code ?? 0}`;
    console.error(`${prefix} Exited unexpectedly (${reason}). Stopping all services...`);
    shutdown(code && code !== 0 ? code : 1);
  });

  return child;
}

startService('api', 'dev:api', COLORS.cyan);
startService('web', 'dev:web', COLORS.magenta);

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
