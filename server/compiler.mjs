import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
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

function findCompiler() {
  const candidates = [
    process.env.COMPILER_GPP?.trim(),
    process.platform === 'win32'
      ? path.resolve(process.cwd(), '.tools', 'w64devkit', 'bin', 'g++.exe')
      : null,
    process.platform === 'win32'
      ? path.resolve(process.cwd(), '.tools', 'w64devkit', 'w64devkit', 'bin', 'g++.exe')
      : null,
    'g++',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate !== 'g++' && !fsSync.existsSync(candidate)) continue;
    const version = probe(candidate, ['--version']);
    if (version) return { path: candidate, version };
  }
  if (process.platform === 'win32') {
    const root = path.resolve(process.cwd(), '.tools', 'w64devkit');
    const stack = [root];
    while (stack.length) {
      const current = stack.pop();
      let entries;
      try {
        entries = fsSync.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (/^g\+\+\.exe$/i.test(entry.name)) {
          const version = probe(full, ['--version']);
          if (version) return { path: full, version };
        }
      }
    }
  }
  return null;
}

const localDetected = (() => {
  const platform = process.platform;
  const compiler = findCompiler();
  const sandbox = probe('bwrap', ['--version']);
  const limiter = probe('prlimit', ['--version']);
  const nativeWindows = platform === 'win32' && Boolean(compiler);
  return {
    available: nativeWindows || Boolean(compiler && sandbox),
    compiler: compiler?.path || null,
    compilerVersion: compiler?.version || null,
    sandbox,
    nativeWindows,
    platform,
    hasPrlimit: Boolean(limiter),
  };
})();

function judge0Settings() {
  const mode = String(process.env.COMPILER_MODE || 'auto').trim().toLowerCase();
  const remoteAllowed = process.env.COMPILER_REMOTE !== '0' && mode !== 'off';
  const useLocal = localDetected.available && mode !== 'remote';
  const useRemote = !useLocal && remoteAllowed && mode !== 'local';
  const languageId = Number.parseInt(process.env.JUDGE0_LANGUAGE_ID || '54', 10) || 54;
  return {
    mode: useLocal ? 'local' : useRemote ? 'remote' : 'none',
    useLocal,
    useRemote,
    remoteAllowed,
    languageId,
    url: (process.env.JUDGE0_URL || 'https://ce.judge0.com').replace(/\/+$/, ''),
    timeoutMs: Math.min(120000, Math.max(5000, Number.parseInt(process.env.JUDGE0_TIMEOUT_MS || '20000', 10) || 20000)),
  };
}

export function compilerStatus() {
  const remote = judge0Settings();
  const available = remote.useLocal || remote.useRemote;
  const native = remote.useLocal && localDetected.nativeWindows;
  return {
    available,
    mode: remote.mode,
    remote: remote.useRemote,
    native,
    gpp: native ? localDetected.compiler : null,
    compiler: remote.useLocal
      ? localDetected.compilerVersion
      : remote.useRemote
        ? `GCC ${remote.languageId === 105 ? '14.1' : '9.2'} (Judge0)`
        : null,
    sandbox: remote.useLocal
      ? native
        ? 'Windows native (без bubblewrap)'
        : localDetected.sandbox
      : remote.useRemote
        ? 'Judge0 (внешний)'
        : null,
    platform: localDetected.platform,
    hasPrlimit: localDetected.hasPrlimit,
    reason: available ? null : remote.remoteAllowed ? 'missing-tools' : 'disabled',
  };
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
  if (!localDetected.hasPrlimit) return ['bwrap', ...bwrap];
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

function runProcess(argv, { input = '', timeoutMs, outputLimit = OUTPUT_LIMIT, cwd } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), {
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env,
        cwd: cwd || undefined,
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
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
        } else {
          process.kill(-child.pid, 'SIGKILL');
        }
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

function truncateOutput(value) {
  const text = String(value || '');
  return text.length > OUTPUT_LIMIT
    ? `${text.slice(0, OUTPUT_LIMIT)}\n… вывод обрезан`
    : text;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function compileRemote({ code, input = '', run = true, compileTimeoutMs = 15000, runTimeoutMs = 3000 }) {
  const remote = judge0Settings();
  if (!remote.useRemote) {
    throw new HTTPError(
      503,
      'Внешняя проверка C++ отключена или недоступна.',
      'COMPILER_UNAVAILABLE',
    );
  }

  const startedAt = Date.now();
  const common = {
    source_code: code,
    language_id: remote.languageId,
    stdin: input,
    cpu_time_limit: Math.max(1, Math.ceil(runTimeoutMs / 1000)),
    wall_time_limit: Math.max(5, Math.ceil(compileTimeoutMs / 1000)),
    memory_limit: 256000,
  };

  const request = async (url, options = {}) => {
    try {
      return await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(remote.timeoutMs),
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error) {
      throw new HTTPError(
        502,
        `Judge0 недоступен: ${error?.message || error}`,
        'COMPILER_REMOTE_UNAVAILABLE',
      );
    }
  };

  let create;
  try {
    create = await request(`${remote.url}/submissions?base64_encoded=false&wait=false`, {
      method: 'POST',
      body: JSON.stringify(common),
    });
  } catch (error) {
    throw error;
  }
  if (create.status === 429) {
    throw new HTTPError(429, 'Judge0 временно ограничил частоту запросов.', 'COMPILER_REMOTE_RATE_LIMIT');
  }
  if (!create.ok) {
    throw new HTTPError(
      502,
      `Judge0 ответил HTTP ${create.status}.`,
      'COMPILER_REMOTE_ERROR',
    );
  }

  let job;
  try {
    job = await create.json();
  } catch {
    throw new HTTPError(502, 'Judge0 вернул некорректный ответ.', 'COMPILER_REMOTE_ERROR');
  }
  if (!job?.token) {
    throw new HTTPError(502, 'Judge0 не вернул идентификатор проверки.', 'COMPILER_REMOTE_ERROR');
  }

  let result = null;
  while (Date.now() - startedAt < remote.timeoutMs) {
    await sleep(500);
    const response = await request(`${remote.url}/submissions/${encodeURIComponent(job.token)}?base64_encoded=false`);
    if (response.status === 429) {
      throw new HTTPError(429, 'Judge0 временно ограничил частоту запросов.', 'COMPILER_REMOTE_RATE_LIMIT');
    }
    if (!response.ok) {
      throw new HTTPError(502, `Judge0 ответил HTTP ${response.status}.`, 'COMPILER_REMOTE_ERROR');
    }
    result = await response.json().catch(() => null);
    const statusId = Number(result?.status?.id);
    if (Number.isFinite(statusId) && statusId > 2) break;
  }

  if (!result || Number(result?.status?.id) <= 2) {
    throw new HTTPError(504, 'Judge0 не успел проверить код за отведённое время.', 'COMPILER_REMOTE_TIMEOUT');
  }

  const statusId = Number(result.status.id);
  const statusText = String(result.status?.description || 'Judge0');
  if (statusId === 13) {
    throw new HTTPError(502, 'Внутренняя ошибка Judge0. Попробуйте ещё раз.', 'COMPILER_REMOTE_ERROR');
  }

  const compileOutput = truncateOutput(result.compile_output || '');
  const message = truncateOutput(result.message || '');
  if (statusId === 6 || statusId === 14) {
    return {
      compiled: false,
      ran: false,
      stage: 'compile',
      compilerOutput: [compileOutput, message, statusText].filter(Boolean).join('\n') || 'Ошибка компиляции.',
      exitCode: null,
      durationMs: Date.now() - startedAt,
      sandbox: 'Judge0 (внешний)',
    };
  }

  const runMs = Number(result.time) > 0 ? Math.round(Number(result.time) * 1000) : Date.now() - startedAt;
  const timedOut = statusId === 5;
  return {
    compiled: true,
    compilerOutput: compileOutput,
    compilerDurationMs: Math.max(0, Date.now() - startedAt - (run ? runMs : 0)),
    sandbox: 'Judge0 (внешний)',
    ran: run,
    stage: run ? 'run' : 'compile',
    run: run
      ? {
          stdout: truncateOutput(result.stdout || ''),
          stderr: truncateOutput(result.stderr || ''),
          exitCode: statusId === 3 ? 0 : 1,
          signal: null,
          timedOut,
          truncated: false,
          durationMs: runMs,
          status: statusText,
        }
      : undefined,
  };
}

async function compileWindows({ code, input = '', run = true, compileTimeoutMs = 15000, runTimeoutMs = 3000 }) {
  const status = compilerStatus();
  if (!status.native || !status.gpp) {
    throw new HTTPError(503, 'Локальный Windows-компилятор не найден.', 'COMPILER_UNAVAILABLE');
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cpp-solve-win-'));
  try {
    await fs.writeFile(path.join(dir, 'main.cpp'), code, { encoding: 'utf8', mode: 0o600 });
    const compile = await runProcess(
      [
        status.gpp,
        '-std=c++17',
        '-O2',
        '-pipe',
        '-Wall',
        '-Wextra',
        '-fdiagnostics-color=never',
        '-o',
        'program.exe',
        'main.cpp',
      ],
      { timeoutMs: compileTimeoutMs, cwd: dir },
    );
    const diagnostics = compilerOutput(compile);

    if (compile.timedOut) {
      return {
        compiled: false,
        ran: false,
        stage: 'compile',
        compilerOutput: diagnostics || 'Компиляция не уложилась в лимит времени.',
        timedOut: true,
        durationMs: compile.durationMs,
        sandbox: status.sandbox,
      };
    }
    if (compile.spawnError) {
      throw new HTTPError(503, `Не удалось запустить g++: ${compile.spawnError}`, 'COMPILER_START_FAILED');
    }
    if (compile.exitCode !== 0) {
      return {
        compiled: false,
        ran: false,
        stage: 'compile',
        compilerOutput: diagnostics || 'Компилятор завершился с ошибкой.',
        exitCode: compile.exitCode,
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
    if (!run) return { ...base, ran: false, stage: 'compile' };

    const execution = await runProcess([path.join(dir, 'program.exe')], {
      input,
      timeoutMs: runTimeoutMs,
      cwd: dir,
    });
    if (execution.spawnError) {
      throw new HTTPError(503, `Не удалось запустить программу: ${execution.spawnError}`, 'RUN_START_FAILED');
    }
    return {
      ...base,
      ran: true,
      stage: 'run',
      run: {
        stdout: execution.stdout,
        stderr: execution.stderr,
        exitCode: execution.exitCode,
        signal: execution.signal,
        timedOut: execution.timedOut,
        truncated: execution.truncated,
        durationMs: execution.durationMs,
      },
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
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
      'Проверка кода недоступна. Установите g++ и bubblewrap или включите внешний Judge0.',
      'COMPILER_UNAVAILABLE',
    );
  }
  if (status.mode === 'remote') {
    return compileRemote({ code, input, run, compileTimeoutMs, runTimeoutMs });
  }
  if (status.native) {
    return compileWindows({ code, input, run, compileTimeoutMs, runTimeoutMs });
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
      { timeoutMs: compileTimeoutMs, cwd: dir },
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
