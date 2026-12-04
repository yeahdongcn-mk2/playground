#!/usr/bin/env node
import { spawn, spawnSync as defaultSpawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createWriteStream,
  existsSync as defaultExistsSync,
  mkdirSync,
  readFileSync as defaultReadFile,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CAPTURE_CONTAINER_FLAG,
  CAPTURE_EGL_ENV,
  CAPTURE_EGL_VARS,
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_IMAGE_TAG_VAR,
  CAPTURE_PLATFORM,
  CAPTURE_PLATFORM_VAR,
  CAPTURE_REPO_ROOT,
  CAPTURE_TARGET_DPR_VAR,
  CAPTURE_TARGET_VAR,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
  assertContainerCaptureEnvironment,
  dprForCaptureTarget,
  normalizeCaptureTargets,
  resolveCaptureImage,
} from './lib/capture-env.mjs';
import { PRINT_CAPTURE_TARGETS_FLAG } from './lib/capture-targets.mjs';
import {
  CAPTURE_SCRIPT_EXTENSION,
  CAPTURE_SCRIPT_TARGET_EXAMPLE,
  assertCaptureDeclarationScript,
  captureTargetLogSlug,
  resolveCaptureScriptTarget,
} from './lib/capture-script-target.mjs';
import { assertPortAvailable, parsePreviewPort } from './lib/preview-port.mjs';

/**
 * Containerised screenshot capture entry (Issue #199).
 *
 * Host side:
 *   npm run screenshots:container -- <target> [passthrough...]
 *
 * `<target>` is either a `screenshots*` npm script from `package.json` or a
 * repository-relative `.mjs` evidence capture script (Issue #647), so a
 * one-off Before / After script does not have to grow the shared target list.
 * It preflights Docker, the pinned image tag against package-lock.json, the
 * target and the target's preview port, resolves the capture targets from the
 * target script's `--print-capture-targets` declaration, builds the local
 * capture image from docker/capture/Dockerfile when needed, then runs either
 * `npm run <target>` (npm target) or `node <script> <passthrough...>` (script
 * path) inside the fixed Playwright container.
 *
 * Both `docker build` and `docker run` request the fixed `linux/amd64`
 * platform, and the built or reused image is inspected so a wrong platform is
 * rejected before a capture starts. The repository is mounted at /work, so the
 * PNGs and the build output are written back to the host; the combined output
 * is also saved under test-results/capture-container/.
 *
 * Container side (the same script, CAPTURE_CONTAINER=1):
 *   It re-validates the image tag, fixed platform, EGL variables and target
 *   DPR, re-resolves the
 *   same script declaration to check the injected targets, installs
 *   dependencies on demand (`npm ci`) and runs the capture command. The shared
 *   capture runtime logs the environment fingerprint once the browser launches.
 *   Font versions are recorded only; nothing pins an unknown font version or
 *   installs extra fonts.
 */

export const CONTAINER_WORKDIR = '/work';
export const CONTAINER_CAPTURE_IMAGE = 'playground-capture';
export const CONTAINER_LOG_DIR = 'test-results/capture-container';
export const CAPTURE_LOCK_HASH_FILE = 'node_modules/.capture-package-lock-hash';

/**
 * Docker label that records the build-input fingerprint on the local capture
 * image. A local image without this label predates the fingerprint check and is
 * rebuilt instead of silently reused.
 */
export const CAPTURE_IMAGE_BUILD_LABEL = 'playground.capture.build-input';

/** npm scripts that can be run through the container entry. */
const EXCLUDED_TARGETS = new Set(['screenshots:container', 'screenshots:baseline']);

export function readPackageScripts({
  packagePath = resolve(CAPTURE_REPO_ROOT, 'package.json'),
  readFile = defaultReadFile,
} = {}) {
  const parsed = JSON.parse(readFile(packagePath, 'utf8'));
  return parsed?.scripts ?? {};
}

/** Sorted list of screenshot targets the container entry accepts. */
export function captureTargets(scripts) {
  return Object.keys(scripts)
    .filter(
      (name) =>
        (name === 'screenshots' || name.startsWith('screenshots:')) &&
        !EXCLUDED_TARGETS.has(name),
    )
    .sort();
}

/**
 * Whether a container target is one of the `screenshots*` npm scripts.
 *
 * Every other accepted target is a repository-relative `.mjs` capture script
 * path (Issue #647); the two kinds differ in how their declaration is resolved
 * and in the command the container runs, so callers ask this instead of
 * re-implementing the whitelist.
 */
export function isNpmCaptureTarget(target, { scripts = readPackageScripts() } = {}) {
  return typeof target === 'string' && captureTargets(scripts).includes(target);
}

/**
 * Whether an unknown value was meant to be a capture script path.
 *
 * Used only for error selection: a path-like value keeps the specific
 * validation error from `resolveCaptureScriptTarget` ("absolute path",
 * "Windows drive path", ".. segment", "not found", ...), while an unrelated
 * value gets the `Unknown container capture target` error that lists the npm
 * targets.
 */
function looksLikeCaptureScriptTarget(value) {
  return (
    typeof value === 'string' &&
    (value.endsWith(CAPTURE_SCRIPT_EXTENSION) ||
      value.includes('/') ||
      value.includes('\\') ||
      value.startsWith('.'))
  );
}

/**
 * Parse the `node scripts/....mjs [args]` invocation of one npm screenshot
 * command.
 *
 * Commands may be prefixed with `npm run build &&`; only the node invocation
 * declares capture targets, and the container entry must never execute the
 * build step itself. Arguments are plain whitespace-separated flags in this
 * repository, so no shell quoting is needed.
 */
export function parseCaptureScriptCommand(command, target = '') {
  const match =
    typeof command === 'string'
      ? /(?:^|&&)\s*node\s+(\S+\.mjs)(?:\s+(.*))?$/.exec(command.trim())
      : null;
  if (match?.[1] === undefined) {
    throw new Error(
      `Cannot resolve capture targets for "${target}": its npm command does not ` +
        `invoke a node capture script (${String(command)}).`,
    );
  }
  const rest = match[2]?.trim() ?? '';
  return { script: match[1], args: rest === '' ? [] : rest.split(/\s+/) };
}

/**
 * Validate the default preview port a capture script declares.
 *
 * `parsePreviewPort` treats a missing or empty environment value as "use the
 * fallback", but a declaration must always name the script's own default: a
 * missing value would otherwise silently fall back to a shared default and hide
 * a script that forgot to declare the port it starts. The accepted values and
 * the 1-65535 range stay owned by `preview-port.mjs`, so the resolver reuses
 * its semantics instead of keeping another range check.
 */
function validateDeclaredPreviewPort(target, script, value) {
  const missing =
    value === undefined ||
    value === null ||
    !['number', 'string'].includes(typeof value) ||
    String(value).trim() === '';
  if (missing) {
    throw new Error(
      `Cannot resolve capture targets for "${target}": "${script}" declared no ` +
        'previewPort (expected the script\'s default port, 1-65535).',
    );
  }

  try {
    return parsePreviewPort(value);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot resolve capture targets for "${target}": "${script}" declared an ` +
        `invalid previewPort ${JSON.stringify(value)} (${detail}).`,
    );
  }
}

/**
 * Capture targets and preview port (Issue #293) one container run records, read
 * from the target script's own `--print-capture-targets` declaration.
 *
 * The container entry does not keep a script-name / flag mapping. An npm target
 * is parsed for the node script and the script's built-in arguments; a
 * repository-relative `.mjs` target runs that script directly. Either way the
 * container passthrough arguments are appended and the same script is asked to
 * print its declaration:
 *
 *   npm target:     node <script> <script args...> <passthrough...> --print-capture-targets
 *   capture script: node <script> <passthrough...> --print-capture-targets
 *
 * The printed one-line JSON is the only source of truth. The declared `script`
 * must name the same path the entry runs (the npm command's script, or the
 * normalized capture script path), the targets must be a non-empty subset of
 * the fixed capture-env DPR contract, and the script's default preview port
 * must be a 1-65535 integer. A missing declaration / non-zero exit / invalid
 * JSON / bad port fails with a readable error before a container is started.
 */
export function resolveCaptureTargets(
  target,
  passthrough = [],
  {
    scripts = readPackageScripts(),
    spawnSync = defaultSpawnSync,
    repoRoot = CAPTURE_REPO_ROOT,
    env = process.env,
    existsSync = defaultExistsSync,
  } = {},
) {
  const npmTarget = isNpmCaptureTarget(target, { scripts });
  let script;
  let invocation;
  if (npmTarget) {
    const parsed = parseCaptureScriptCommand(scripts[target], target);
    script = parsed.script;
    invocation = [
      script,
      ...parsed.args,
      ...passthrough,
      PRINT_CAPTURE_TARGETS_FLAG,
    ];
  } else {
    // A script path is validated (shape, containment, existence) before node
    // runs it. The normalized path is what the declaration must name, so a
    // different spelling in the printed JSON is caught below.
    script = resolveCaptureScriptTarget(target, { repoRoot, existsSync }).script;
    invocation = [script, ...passthrough, PRINT_CAPTURE_TARGETS_FLAG];
  }
  const printable = invocation.join(' ');
  const result = spawnSync(process.execPath, invocation, {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
  });

  if (result?.error) {
    throw new Error(
      `Cannot resolve capture targets for "${target}" with "node ${printable}": ` +
        result.error.message,
    );
  }
  const status = result?.status;
  if (status !== 0) {
    const detail = String(result?.stderr ?? result?.stdout ?? '').trim();
    const exit = status === null || status === undefined ? 'no status' : `code ${status}`;
    throw new Error(
      `Cannot resolve capture targets for "${target}": "node ${printable}" exited ` +
        `with ${exit}${detail === '' ? '' : `: ${detail}`}.`,
    );
  }

  const stdout = String(result?.stdout ?? '').trim();
  let declaration;
  try {
    declaration = JSON.parse(stdout);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot resolve capture targets for "${target}": "node ${printable}" did not ` +
        `print one JSON capture-target declaration (${stdout === '' ? 'empty stdout' : stdout}): ${detail}.`,
    );
  }

  if (declaration === null || typeof declaration !== 'object') {
    throw new Error(
      `Cannot resolve capture targets for "${target}": the declaration from ` +
        `"node ${printable}" is not a JSON object.`,
    );
  }
  if (npmTarget) {
    if (declaration.script !== script) {
      throw new Error(
        `Cannot resolve capture targets for "${target}": the declaration names ` +
          `script "${String(declaration.script)}" but the npm command runs "${script}".`,
      );
    }
  } else {
    try {
      assertCaptureDeclarationScript(declaration, script);
    } catch (error) {
      throw new Error(
        `Cannot resolve capture targets for "${target}": ` +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  let declaredTargets;
  try {
    declaredTargets = normalizeCaptureTargets(declaration.targets);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot use the capture target declaration from "${script}": ${detail}`,
    );
  }
  if (declaredTargets === null) {
    throw new Error(
      `Cannot resolve capture targets for "${target}": "${script}" declared no ` +
        'capture targets.',
    );
  }

  const previewPort = validateDeclaredPreviewPort(
    target,
    script,
    declaration.previewPort,
  );

  return { script, targets: declaredTargets, previewPort };
}

/** Parse `<target> [passthrough...]` from the npm wrapper. */
export function parseContainerCaptureArgs(
  argv = process.argv.slice(2),
  {
    scripts = readPackageScripts(),
    repoRoot = CAPTURE_REPO_ROOT,
    existsSync = defaultExistsSync,
  } = {},
) {
  const allowed = captureTargets(scripts);
  const [target, ...passthrough] = argv;
  const targetHelp =
    `Available targets: ${allowed.join(', ')}; or a repository-relative .mjs ` +
    `capture script such as ${CAPTURE_SCRIPT_TARGET_EXAMPLE}.`;
  if (target === undefined || target === '') {
    throw new Error(
      `Usage: npm run screenshots:container -- <target> [passthrough...]. ${targetHelp}`,
    );
  }
  if (allowed.includes(target)) {
    return { target, passthrough };
  }

  try {
    // A script path is normalized to its POSIX repository-relative spelling, so
    // the declaration assertion, docker command and log name all agree on one
    // value even when the caller typed `./` or repeated `/`.
    const resolved = resolveCaptureScriptTarget(target, { repoRoot, existsSync });
    return { target: resolved.script, passthrough };
  } catch (error) {
    if (!looksLikeCaptureScriptTarget(target)) {
      throw new Error(
        `Unknown container capture target "${target}". ${targetHelp}`,
      );
    }
    throw error;
  }
}

/** Fail with a readable error when the Docker CLI or daemon is missing. */
export function preflightDocker({ spawnSync = defaultSpawnSync } = {}) {
  const result = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
    encoding: 'utf8',
  });
  if (result?.error) {
    if (result.error.code === 'ENOENT') {
      throw new Error(
        'Docker CLI was not found: install Docker to use npm run screenshots:container.',
      );
    }
    throw new Error(`Docker is not available: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? '').trim() || 'no detail';
    throw new Error(
      `Docker daemon is not reachable (docker info exited with ${result.status}): ${detail}`,
    );
  }
}

/** Local image name that wraps the pinned Playwright base image. */
export function localCaptureImageName(tag = PLAYWRIGHT_IMAGE_PIN.tag) {
  return `${CONTAINER_CAPTURE_IMAGE}:${tag}`;
}

/** Format that prints an image's OS / architecture from `docker image inspect`. */
const CAPTURE_IMAGE_PLATFORM_FORMAT = '{{.Os}}/{{.Architecture}}';

/** The fixed container command a human re-runs after fixing the capture platform. */
function recaptureCommand(target) {
  return `npm run screenshots:container -- ${target ?? '<target>'}`;
}

/**
 * Fail unless the local image's `Os` / `Architecture` is the fixed platform.
 *
 * `docker build --platform` and `docker run --platform` request the platform,
 * but the image actually produced or reused is what decides the browser bytes,
 * so the entry inspects it. The pinned digest is included in the error because
 * the same multi-arch digest resolves to another image on another platform;
 * the recapture command keeps the remediation concrete.
 */
function assertCaptureImagePlatform({
  spawnSync = defaultSpawnSync,
  localImage,
  digest,
  target,
}) {
  const inspected = spawnSync(
    'docker',
    ['image', 'inspect', '--format', CAPTURE_IMAGE_PLATFORM_FORMAT, localImage],
    { encoding: 'utf8' },
  );
  const command = recaptureCommand(target);
  if (inspected?.error) {
    throw new Error(
      `Cannot inspect ${localImage} for the fixed capture platform "${CAPTURE_PLATFORM}" ` +
        `(image digest ${digest}): ${inspected.error.message}. Re-capture with: ${command}`,
    );
  }
  if (inspected.status !== 0) {
    const detail = String(inspected.stderr ?? '').trim() || 'no detail';
    throw new Error(
      `Cannot inspect ${localImage} for the fixed capture platform "${CAPTURE_PLATFORM}" ` +
        `(image digest ${digest}, exit ${inspected.status}): ${detail}. ` +
        `Re-capture with: ${command}`,
    );
  }

  const actual = String(inspected.stdout ?? '').trim();
  if (actual === CAPTURE_PLATFORM) {
    return;
  }
  throw new Error(
    `Capture image ${localImage} is platform "${actual === '' ? 'unavailable' : actual}", ` +
      `but the fixed capture platform is "${CAPTURE_PLATFORM}" (image digest ${digest}). ` +
      `The host cannot provide the ${CAPTURE_PLATFORM} capture image; run the capture on ` +
      `an amd64 host or enable amd64 emulation, then re-capture with: ${command}`,
  );
}

/**
 * Stable sha256 of every input that changes the local capture image.
 *
 * A local `playground-capture:<tag>` image is only reusable when it was built
 * from the same Playwright pin (tag + digest), the same fixed platform and the
 * same `docker/capture/Dockerfile` contents. Changing either input changes the
 * fingerprint, so the image is rebuilt instead of silently reusing an image
 * that no longer describes the injected `CAPTURE_IMAGE_DIGEST`.
 */
export function captureImageBuildInputFingerprint({
  tag = PLAYWRIGHT_IMAGE_PIN.tag,
  digest = PLAYWRIGHT_IMAGE_PIN.digest,
  platform = CAPTURE_PLATFORM,
  dockerfile,
} = {}) {
  if (typeof dockerfile !== 'string') {
    throw new TypeError(
      'captureImageBuildInputFingerprint needs the docker/capture/Dockerfile contents.',
    );
  }
  return createHash('sha256')
    .update(JSON.stringify({ tag, digest, platform, dockerfile }))
    .digest('hex');
}

/** Returns the image reference every FROM instruction of a Dockerfile names. */
function dockerfileFromImages(dockerfile) {
  const images = [];
  for (const line of dockerfile.split(/\r?\n/)) {
    const match = /^\s*FROM\s+(?:--\S+\s+)?(\S+)/i.exec(line);
    if (match?.[1] !== undefined) {
      images.push(match[1]);
    }
  }
  return images;
}

/**
 * Fail with a readable error when the Dockerfile's runtime base image drifts
 * from the pinned Playwright image.
 *
 * The container entry injects `CAPTURE_IMAGE_DIGEST`, so a Dockerfile built on
 * another base image would make the capture log claim a digest that did not
 * produce the pixels. The last FROM stage is the runtime image; intermediate
 * build stages are still covered by the Dockerfile content fingerprint.
 */
function assertDockerfileMatchesCaptureImage({
  dockerfile,
  dockerfilePath,
  tag,
  digest,
}) {
  const expected = `${PLAYWRIGHT_IMAGE_REPOSITORY}:${tag}@${digest}`;
  const images = dockerfileFromImages(dockerfile);
  const actual = images.at(-1);
  if (actual === undefined) {
    throw new Error(
      `Cannot use the capture image: ${dockerfilePath} has no FROM instruction. ` +
        `Expected FROM ${expected}.`,
    );
  }
  if (actual !== expected) {
    throw new Error(
      `Capture image base mismatch in ${dockerfilePath}: expected FROM ${expected}, ` +
        `found FROM ${actual}. Update PLAYWRIGHT_IMAGE_PIN and the Dockerfile together, ` +
        `otherwise CAPTURE_IMAGE_DIGEST would not describe the image that runs.`,
    );
  }
}

/**
 * Build the local capture image when it is missing or was built from other
 * inputs.
 *
 * The image is tagged with the Docker label
 * `playground.capture.build-input`; an image whose label matches the current
 * fingerprint is reused, while a missing label (an image from before this
 * check) or a changed tag / digest / Dockerfile rebuilds it.
 */
export function ensureCaptureImage({
  spawnSync = defaultSpawnSync,
  repoRoot = CAPTURE_REPO_ROOT,
  tag = PLAYWRIGHT_IMAGE_PIN.tag,
  digest = PLAYWRIGHT_IMAGE_PIN.digest,
  target,
  readFile = defaultReadFile,
} = {}) {
  const localImage = localCaptureImageName(tag);
  const dockerfilePath = resolve(repoRoot, 'docker/capture/Dockerfile');
  let dockerfile;
  try {
    dockerfile = readFile(dockerfilePath, 'utf8');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read ${dockerfilePath} for ${localImage}: ${detail}`);
  }

  assertDockerfileMatchesCaptureImage({ dockerfile, dockerfilePath, tag, digest });
  const fingerprint = captureImageBuildInputFingerprint({ tag, digest, dockerfile });

  const inspect = spawnSync(
    'docker',
    [
      'image',
      'inspect',
      '--format',
      `{{ index .Config.Labels "${CAPTURE_IMAGE_BUILD_LABEL}" }}`,
      localImage,
    ],
    { encoding: 'utf8' },
  );
  if (
    !inspect?.error &&
    inspect.status === 0 &&
    String(inspect.stdout ?? '').trim() === fingerprint
  ) {
    assertCaptureImagePlatform({ spawnSync, localImage, digest, target });
    return localImage;
  }

  // The Dockerfile has no COPY, so the small docker/capture directory is
  // enough of a build context: node_modules and screenshots never get sent.
  const built = spawnSync(
    'docker',
    [
      'build',
      '--platform',
      CAPTURE_PLATFORM,
      '--label',
      `${CAPTURE_IMAGE_BUILD_LABEL}=${fingerprint}`,
      '--file',
      dockerfilePath,
      '--tag',
      localImage,
      resolve(repoRoot, 'docker/capture'),
    ],
    { encoding: 'utf8' },
  );
  if (built?.error) {
    throw new Error(
      `Cannot build ${localImage} for platform ${CAPTURE_PLATFORM}: ${built.error.message}`,
    );
  }
  if (built.status !== 0) {
    const detail = String(built.stderr ?? '').trim() || 'no detail';
    throw new Error(
      `Docker build for ${localImage} (platform ${CAPTURE_PLATFORM}, image digest ` +
        `${digest}) failed (exit ${built.status}): ${detail}. ` +
        `The host could not provide the ${CAPTURE_PLATFORM} capture image; re-capture ` +
        `with: ${recaptureCommand(target)}`,
    );
  }
  assertCaptureImagePlatform({ spawnSync, localImage, digest, target });
  return localImage;
}

/** Host-side `docker run` arguments for one capture target. */
export function buildDockerRunArgs({
  target,
  passthrough = [],
  repoRoot = CAPTURE_REPO_ROOT,
  image,
  containerImage = image?.reference,
  imageTag = image?.tag ?? PLAYWRIGHT_IMAGE_PIN.tag,
  imageDigest = image?.digest ?? PLAYWRIGHT_IMAGE_PIN.digest,
  uid = typeof process.getuid === 'function' ? process.getuid() : 1000,
  gid = typeof process.getgid === 'function' ? process.getgid() : 1000,
  // Resolved runtime port: omitted means the port the target script declared;
  // an explicit null omits the PREVIEW_PORT injection.
  previewPort,
  // Declaration already resolved for this target; when supplied, the entry
  // reuses it instead of spawning the target script a second time.
  declaration,
  env = process.env,
  scripts = readPackageScripts(),
  spawnSync = defaultSpawnSync,
  existsSync = defaultExistsSync,
} = {}) {
  if (image === undefined || containerImage === undefined) {
    throw new Error('buildDockerRunArgs needs the resolved capture image.');
  }
  const { targets: declaredTargets, previewPort: declaredPreviewPort, script } =
    declaration ??
    resolveCaptureTargets(target, passthrough, {
      scripts,
      spawnSync,
      repoRoot,
      env,
      existsSync,
    });
  const containerTarget = isNpmCaptureTarget(target, { scripts })
    ? target
    : script;
  const resolvedPreviewPort =
    previewPort === undefined ? declaredPreviewPort : previewPort;
  const args = [
    'run',
    '--rm',
    '--platform',
    CAPTURE_PLATFORM,
    '--init',
    '--ipc',
    'host',
    '--network',
    'host',
    '--user',
    `${uid}:${gid}`,
    '--workdir',
    CONTAINER_WORKDIR,
    '--volume',
    `${repoRoot}:${CONTAINER_WORKDIR}`,
    '--env',
    'HOME=/tmp',
    '--env',
    `${CAPTURE_CONTAINER_FLAG}=1`,
    '--env',
    `${CAPTURE_IMAGE_TAG_VAR}=${imageTag}`,
    '--env',
    `${CAPTURE_IMAGE_DIGEST_VAR}=${imageDigest}`,
    '--env',
    `${CAPTURE_PLATFORM_VAR}=${CAPTURE_PLATFORM}`,
    '--env',
    `${CAPTURE_TARGET_VAR}=${declaredTargets.join(',')}`,
    '--env',
    `${CAPTURE_TARGET_DPR_VAR}=${declaredTargets.map((captureTarget) => dprForCaptureTarget(captureTarget)).join(',')}`,
  ];

  for (const name of CAPTURE_EGL_VARS) {
    args.push('--env', `${name}=${CAPTURE_EGL_ENV[name]}`);
  }
  if (resolvedPreviewPort !== null) {
    args.push('--env', `PREVIEW_PORT=${resolvedPreviewPort}`);
  }
  if (env.BASE_URL !== undefined && env.BASE_URL !== '') {
    args.push('--env', `BASE_URL=${env.BASE_URL}`);
  }

  args.push(containerImage, containerTarget, ...passthrough);
  return args;
}

function waitForChild(child, command) {
  return new Promise((resolvePromise, reject) => {
    child.once('error', (error) => {
      reject(new Error(`Failed to start ${command}: ${error.message}`));
    });
    child.once('exit', (code, signal) => {
      resolvePromise({ code, signal });
    });
  });
}

function runCommand({ spawn: spawnImpl = spawn, command, args, env, stdio = 'inherit' }) {
  return waitForChild(spawnImpl(command, args, { stdio, env }), command);
}

function lockfileHash({
  repoRoot = CAPTURE_REPO_ROOT,
  readFile = defaultReadFile,
} = {}) {
  return createHash('sha256')
    .update(readFile(resolve(repoRoot, 'package-lock.json')))
    .digest('hex');
}

/**
 * Install dependencies inside the container only when node_modules is missing
 * or was built from a different package-lock.json.
 */
export async function ensureContainerDependencies({
  repoRoot = CAPTURE_REPO_ROOT,
  env = process.env,
  spawn: spawnImpl = spawn,
  readFile = defaultReadFile,
  existsSync = defaultExistsSync,
  writeFile = writeFileSync,
} = {}) {
  const hash = lockfileHash({ repoRoot, readFile });
  const marker = resolve(repoRoot, CAPTURE_LOCK_HASH_FILE);
  let current = null;
  try {
    current = readFile(marker, 'utf8').trim();
  } catch {
    current = null;
  }
  if (current === hash && existsSync(resolve(repoRoot, 'node_modules'))) {
    return false;
  }

  const { code } = await runCommand({
    spawn: spawnImpl,
    command: 'npm',
    args: ['ci', '--no-audit', '--no-fund'],
    env,
  });
  if (code !== 0) {
    throw new Error(`npm ci inside the capture container failed (exit ${code}).`);
  }

  writeFile(marker, `${hash}\n`);
  return true;
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/**
 * Run one screenshot target through the fixed capture container, or (inside
 * that container) run it directly after validating the injected environment.
 */
export async function runContainerCapture({
  argv = process.argv.slice(2),
  env = process.env,
  spawn: spawnImpl = spawn,
  spawnSync = defaultSpawnSync,
  readFile = defaultReadFile,
  existsSync = defaultExistsSync,
  repoRoot = CAPTURE_REPO_ROOT,
  packagePath = resolve(repoRoot, 'package.json'),
  lockfilePath = resolve(repoRoot, 'package-lock.json'),
  logDir = resolve(repoRoot, CONTAINER_LOG_DIR),
  ensureDependencies = ensureContainerDependencies,
  checkPort = assertPortAvailable,
  logger = console,
  now = timestamp,
  uid = typeof process.getuid === 'function' ? process.getuid() : 1000,
  gid = typeof process.getgid === 'function' ? process.getgid() : 1000,
} = {}) {
  const scripts = readPackageScripts({ packagePath, readFile });
  const { target, passthrough } = parseContainerCaptureArgs(argv, {
    scripts,
    repoRoot,
    existsSync,
  });
  const image = resolveCaptureImage({ readFile, lockfilePath });

  if (env[CAPTURE_CONTAINER_FLAG] === '1') {
    // Validate everything that does not need the capture script before npm ci:
    // a malformed injected environment should fail without installing anything.
    assertContainerCaptureEnvironment({
      env,
      version: image.version,
    });
    await ensureDependencies({ repoRoot, env, readFile, existsSync });

    // The declaration comes from the target script itself, not from a
    // script-name / flag table. Re-resolve it inside the container and compare
    // the result with the values the host injected.
    const { script, targets } = resolveCaptureTargets(target, passthrough, {
      scripts,
      spawnSync,
      repoRoot,
      env,
      existsSync,
    });
    assertContainerCaptureEnvironment({
      env,
      targets,
      version: image.version,
    });

    // npm targets run through their npm script; a capture script path runs
    // node directly, with the passthrough flags appended unchanged.
    const npmTarget = isNpmCaptureTarget(target, { scripts });
    const command = npmTarget ? 'npm' : process.execPath;
    const commandArgs = npmTarget
      ? ['run', target, ...(passthrough.length > 0 ? ['--', ...passthrough] : [])]
      : [script, ...passthrough];
    const commandLabel = npmTarget ? `npm run ${target}` : `node ${script}`;
    const { code, signal } = await runCommand({
      spawn: spawnImpl,
      command,
      args: commandArgs,
      env,
    });
    if (code !== 0) {
      throw new Error(
        `Capture command "${commandLabel}" failed` +
          `${signal === null || signal === undefined ? ` (exit ${code})` : ` (signal ${signal})`}.`,
      );
    }
    return code;
  }

  preflightDocker({ spawnSync });
  // The default port comes from the target script's own declaration; the entry
  // no longer keeps a target-name / port table. PREVIEW_PORT only overrides the
  // runtime port and leaves the declaration unchanged in the container.
  const declaration = resolveCaptureTargets(target, passthrough, {
    scripts,
    spawnSync,
    repoRoot,
    env,
    existsSync,
  });
  const previewPort = parsePreviewPort(env.PREVIEW_PORT, declaration.previewPort);
  // A non-empty BASE_URL points the capture at an external preview, so the
  // target never starts its own port (the `before` modes). Probing that port
  // would reject a shared host because of an unrelated listener.
  const usesExternalPreview = env.BASE_URL !== undefined && env.BASE_URL !== '';
  if (!usesExternalPreview) {
    try {
      await checkPort(previewPort);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Cannot run container capture "${target}": ${detail}`);
    }
  }

  const localImage = ensureCaptureImage({
    spawnSync,
    repoRoot,
    tag: image.tag,
    digest: image.digest,
    target,
    readFile,
  });
  const args = buildDockerRunArgs({
    target,
    passthrough,
    repoRoot,
    image,
    containerImage: localImage,
    imageTag: image.tag,
    imageDigest: image.digest,
    previewPort,
    declaration,
    env,
    uid,
    gid,
    scripts,
    spawnSync,
    existsSync,
  });

  mkdirSync(logDir, { recursive: true });
  const logPath = join(logDir, `${captureTargetLogSlug(target)}-${now()}.log`);
  const stream = createWriteStream(logPath);

  logger.log(`capture image: ${localImage} (${image.reference})`);
  logger.log(`capture log: ${logPath}`);
  logger.log(`docker ${args.join(' ')}`);

  let child;
  try {
    child = spawnImpl('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    stream.end();
    throw new Error(
      `Cannot start the capture container: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const forward = (chunk, sink) => {
    sink.write(chunk);
    stream.write(chunk);
  };
  child.stdout?.on('data', (chunk) => forward(chunk, process.stdout));
  child.stderr?.on('data', (chunk) => forward(chunk, process.stderr));

  try {
    const { code, signal } = await waitForChild(child, 'docker run');
    if (code !== 0) {
      throw new Error(
        `Container capture "${target}" failed` +
          `${signal === null || signal === undefined ? ` (exit ${code})` : ` (signal ${signal})`}. ` +
          `See ${logPath}.`,
      );
    }
    return code;
  } finally {
    stream.end();
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  runContainerCapture()
    .then((code) => {
      process.exitCode = code ?? 0;
    })
    .catch((error) => {
      console.error(
        `screenshots:container: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    });
}
