import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { HTTPError } from './util.mjs';

const SANDBOX_PATHS = [
  ['/usr', '/usr'],
  ['/lib', '/lib'],
  ['/lib64', '/lib64'],
  ['/etc/ld.so.cache', '/etc/ld.so.cache'],
];

const OUTPUT_LIMIT = 100 * 1024;

function firstLine(text) {
  return String(text || '').split(/\r?\n/, 1)[0].trim();
}

function probe(command, args) {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error || result.status !== 0) return null;
    return firstLine(result.stdout) || firstLine(result.stderr);
  } catch {
    return null;
  }
}

const detected = (() => {
  const platform = process.platform;
  const compiler = probe('g++', ['--version']);
  const sandbox = probe('bwrap', ['--version']);
  const limiter = probe('prlimit', ['--version']);
  const available = Boolean(compiler && sandbox);
  return {
    available,
    compiler,
    sandbox,
    platform,
    hasPrlimit: Boolean(limiter),
    reason: available ? null : platform === 'win32' ? 'windows' : 'missing-tools',
  };
})();

export function compilerStatus() {
  return { ...detected };
}

function bwrapArgs({ dir, writable, command }) {
  const args = [
    '--die-with-parent',
    '--new-session',
    '--unshare-all',
    '--clearenv',
    '--setenv',
    'PATH',
    '/usr/bin',
    '--setenv',
    'HOME',
    '/tmp',
    '--setenv',
    'LC_ALL',
    'C',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--tmpfs',
    '/tmp',
  ];

  for (const [source, target] of SANDBOX_PATHS) {
    args.push('--ro-bind-try', source, target);
  }

  args.push(writable ? '--bind' : '--ro-bind', dir, '/box');
  args.push('--chdir', writable ? '/box' : '/tmp');
  args.push('--', ...command);
  return args;
}

function withLimits(bwrap, { as, cpu, fsize }) {
  if (!detected.hasPrlimit) return ['bwrap', ...bwrap];
  return [
    'prlimit',
    `--as=${as}`,
    `--cpu=${cpu}`,
    `--fsize=${fsize}`,
    '--',
    'bwrap',
    ...bwrap,
  ];
}

function runProcess(argv, { input = '', timeoutMs, outputLimit = OUTPUT_LIMIT }) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), {
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env,
      });
    } catch (error) {
      resolve({
        stdout: '',
        stderr: '',
        exitCode: null,
        signal: null,
        timedOut: false,
        truncated: false,
        durationMs: 0,
        spawnError: String(error?.message || error),
      });
      return;
    }

    const startedAt = Date.now();
    const stdout = [];
    const stderr = [];
    const sizes = { stdout: 0, stderr: 0 };
    let truncated = false;
    let timedOut = false;
    let settled = false;
    let killTimer = null;

    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);

    function kill() {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // Процесс уже завершился.
        }
      }
      // На случай, если close не придёт после SIGKILL.
      killTimer = setTimeout(() => finish(null, 'SIGKILL'), 1000);
      killTimer.unref?.();
    }

    function collect(stream, chunks) {
      return (chunk) => {
        if (settled) return;
        const used = sizes[stream];
        const remaining = outputLimit - used;
        if (remaining <= 0) {
          truncated = true;
          return;
        }
        if (chunk.length > remaining) {
          chunks.push(chunk.subarray(0, remaining));
          sizes[stream] = outputLimit;
          truncated = true;
          kill();
        } else {
          chunks.push(chunk);
          sizes[stream] += chunk.length;
        }
      };
    }

    function finish(exitCode, signal, spawnError = null) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        exitCode,
        signal: signal || null,
        timedOut,
        truncated,
        durationMs: Date.now() - startedAt,
        spawnError,
      });
    }

    child.stdout.on('data', collect('stdout', stdout));
    child.stderr.on('data', collect('stderr', stderr));
    child.on('error', (error) => {
      finish(null, null, String(error?.message || error));
    });
    child.on('close', (code, signal) => finish(code, signal));
    child.stdin.on('error', () => {
      // Программа могла завершиться, не прочитав весь вход.
    });

    try {
      if (input) child.stdin.write(input);
      child.stdin.end();
    } catch {
      // Ошибка записи уже отразится в close/error.
    }
  });
}

function compileCommand() {
  return [
    'g++',
    '-std=c++17',
    '-O2',
    '-pipe',
    '-Wall',
    '-Wextra',
    '-fdiagnostics-color=never',
    '-o',
    'program',
    'main.cpp',
  ];
}

function compilerOutput(result) {
  return [result.stdout, result.stderr]
    .filter((value) => value.trim())
    .join('\n')
    .trim();
}

/**
 * Компилирует код и (по желанию) запускает его в bubblewrap:
 * без сети, без доступа к домашней папке, с лимитами времени, памяти и вывода.
 */
export async function compileAndRun({
  code,
  input = '',
  run = true,
  compileTimeoutMs = 15000,
  runTimeoutMs = 3000,
}) {
  const status = compilerStatus();
  if (!status.available) {
    throw new HTTPError(
      503,
      'Проверка кода недоступна. Установите g++ и bubblewrap, затем перезапустите сервер.',
      'COMPILER_UNAVAILABLE',
    );
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cpp-solve-'));
  try {
    const file = path.join(dir, 'main.cpp');
    await fs.writeFile(file, code, { encoding: 'utf8', mode: 0o600 });

    const compile = await runProcess(
      withLimits(
        bwrapArgs({ dir, writable: true, command: compileCommand() }),
        { as: 2 * 1024 ** 3, cpu: 15, fsize: 64 * 1024 ** 2 },
      ),
      { timeoutMs: compileTimeoutMs },
    );

    const diagnostics = compilerOutput(compile);

    if (compile.timedOut) {
      return {
        compiled: false,
        ran: false,
        stage: 'compile',
        compilerOutput: diagnostics || 'Компиляция не уложилась в лимит времени.',
        timedOut: true,
        exitCode: compile.exitCode,
        durationMs: compile.durationMs,
        sandbox: status.sandbox,
      };
    }
    if (compile.spawnError) {
      throw new HTTPError(
        503,
        `Не удалось запустить компилятор: ${compile.spawnError}`,
        'COMPILER_START_FAILED',
      );
    }
    if (compile.exitCode !== 0) {
      return {
        compiled: false,
        ran: false,
        stage: 'compile',
        compilerOutput:
          diagnostics || 'Компилятор завершился с ошибкой, но не вывел диагностику.',
        exitCode: compile.exitCode,
        signal: compile.signal,
        durationMs: compile.durationMs,
        sandbox: status.sandbox,
      };
    }

    const base = {
      compiled: true,
      compilerOutput: diagnostics,
      compilerDurationMs: compile.durationMs,
      sandbox: status.sandbox,
    };

    if (!run) {
      return { ...base, ran: false, stage: 'compile' };
    }

    const execution = await runProcess(
      withLimits(
        bwrapArgs({ dir, writable: false, command: ['/box/program'] }),
        { as: 512 * 1024 ** 2, cpu: Math.ceil(runTimeoutMs / 1000) + 2, fsize: 1024 ** 2 },
      ),
      { input, timeoutMs: runTimeoutMs },
    );

    if (execution.spawnError) {
      throw new HTTPError(
        503,
        `Не удалось запустить программу: ${execution.spawnError}`,
        'RUN_START_FAILED',
      );
    }

    const timedOut =
      execution.timedOut ||
      execution.signal === 'SIGXCPU' ||
      ((execution.exitCode === 137 || execution.exitCode === 152) &&
        !execution.truncated &&
        execution.durationMs >= Math.min(1000, runTimeoutMs / 2));
    return {
      ...base,
      ran: true,
      stage: 'run',
      run: {
        stdout: execution.stdout,
        stderr: execution.stderr,
        exitCode: execution.exitCode,
        signal: execution.signal,
        timedOut,
        truncated: execution.truncated,
        durationMs: execution.durationMs,
      },
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
