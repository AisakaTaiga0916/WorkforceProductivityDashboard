/**
 * Production deploy (Windows / Linux) with release preservation:
 *   1) stash dirty worktree if needed
 *   2) git pull origin main
 *   3) stop app (frees Windows Prisma/file locks)
 *   4) move current `.next` → `.next-previous` (keep prior release)
 *   5) npm run build into a fresh `.next`
 *   6) on build failure: restore `.next-previous` and restart
 *   7) migrate primary (+ auth; secondary skipped)
 *      Migrations must stay backward-compatible with the previous release
 *      so a build/health rollback can still run against the DB.
 *   8) start via PM2 / server-ctl
 *   9) health-check HTTP; on failure restore previous release and restart
 *
 * Usage:
 *   npm run deploy:prod
 *   node scripts/production-deploy.cjs
 *   node scripts/production-deploy.cjs --skip-pull
 *   node scripts/production-deploy.cjs --no-stash
 */
const { execSync, spawnSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");

const root = path.join(__dirname, "..");
const isWin = process.platform === "win32";
const pm2Home = path.join(root, ".pm2");
const skipPull = process.argv.includes("--skip-pull");
const noStash = process.argv.includes("--no-stash");
const nextDir = path.join(root, ".next");
const previousNextDir = path.join(root, ".next-previous");

const opts = {
  stdio: "inherit",
  cwd: root,
  env: { ...process.env, PM2_HOME: pm2Home },
  shell: isWin,
};

function log(msg) {
  console.log(`\n=== ${msg} ===`);
}

function run(cmd, extra = {}) {
  console.log(`$ ${cmd}`);
  execSync(cmd, { ...opts, ...extra });
}

function runCapture(cmd) {
  return execSync(cmd, {
    cwd: root,
    env: opts.env,
    shell: isWin,
    encoding: "utf8",
  }).trim();
}

function gitDirty() {
  const out = runCapture("git status --porcelain");
  return out.length > 0;
}

function stopApp() {
  log("Stop app");
  const ctl = `"${process.execPath}" "${path.join(root, "scripts", "server-ctl.cjs")}"`;
  const pm2 = `"${process.execPath}" "${path.join(root, "scripts", "pm2-run.cjs")}"`;
  if (isWin) {
    try {
      run(`${ctl} stop`);
    } catch {
      /* not running */
    }
    return;
  }
  try {
    run(`${pm2} stop ticket_system_v3`);
  } catch {
    /* not registered */
  }
}

function startApp() {
  log("Start app (PM2 / server-ctl)");
  const ctl = `"${process.execPath}" "${path.join(root, "scripts", "server-ctl.cjs")}"`;
  const pm2 = `"${process.execPath}" "${path.join(root, "scripts", "pm2-run.cjs")}"`;
  if (isWin) {
    run(`${ctl} start`);
    run(`${ctl} status`);
    return;
  }
  try {
    run(`${pm2} restart ticket_system_v3 --update-env`);
  } catch {
    run(`${pm2} start ecosystem.config.cjs`);
  }
  try {
    run(`${pm2} save`);
  } catch {
    /* optional */
  }
  run(`${pm2} list`);
}

/** Preserve the running release before building a replacement. */
function preserveCurrentRelease() {
  if (!fs.existsSync(nextDir)) {
    console.log("No current .next to preserve.");
    return false;
  }
  log("Preserve current .next as .next-previous");
  if (fs.existsSync(previousNextDir)) {
    fs.rmSync(previousNextDir, { recursive: true, force: true });
  }
  fs.renameSync(nextDir, previousNextDir);
  return true;
}

/** Restore the previous release after a failed build or health check. */
function restorePreviousRelease() {
  if (!fs.existsSync(previousNextDir)) {
    console.warn("No .next-previous available to restore.");
    return false;
  }
  log("Restore previous .next from .next-previous");
  if (fs.existsSync(nextDir)) {
    fs.rmSync(nextDir, { recursive: true, force: true });
  }
  fs.renameSync(previousNextDir, nextDir);
  return true;
}

function migrate() {
  log("Migrate databases");
  run("npm run db:migrate:deploy:primary");
  try {
    run("npm run db:migrate:deploy:auth");
  } catch {
    console.warn("Auth migrate deploy failed; falling back to db push.");
    run("npx prisma db push --schema=prisma/db-auth/schema.prisma --skip-generate");
  }
  console.log("Skipping secondary MySQL migrate (ETL-managed).");
}

function healthCheck() {
  log("Health check");
  // Load PORT from env files the same way ecosystem does
  let port = process.env.PORT || "3000";
  for (const name of [".env", ".env.production"]) {
    const p = path.join(root, name);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*PORT\s*=\s*(.+)\s*$/);
      if (m) port = m[1].replace(/^["']|["']$/g, "").trim() || port;
    }
  }
  const url = `http://127.0.0.1:${port}/`;
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 15000 }, (res) => {
      console.log(`GET ${url} → ${res.statusCode}`);
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on("error", (err) => {
      console.warn(`Health check failed: ${err.message}`);
      resolve(false);
    });
    req.on("timeout", () => {
      req.destroy();
      console.warn("Health check timed out");
      resolve(false);
    });
  });
}

function sleepSeconds(seconds) {
  if (!isWin) {
    try {
      spawnSync("sleep", [String(seconds)], { stdio: "ignore" });
      return;
    } catch {
      /* fall through */
    }
  }
  try {
    spawnSync(
      "powershell",
      ["-NoProfile", "-Command", `Start-Sleep -Seconds ${seconds}`],
      { stdio: "ignore" },
    );
  } catch {
    /* ignore */
  }
}

async function main() {
  log("Production deploy start");
  console.log(
    JSON.stringify(
      {
        cwd: root,
        branch: runCapture("git rev-parse --abbrev-ref HEAD"),
        head: runCapture("git rev-parse --short HEAD"),
        skipPull,
        noStash,
        platform: process.platform,
      },
      null,
      2,
    ),
  );

  let stashed = false;
  if (!skipPull) {
    if (gitDirty()) {
      if (noStash) {
        throw new Error(
          "Working tree is dirty. Commit/stash first, or omit --no-stash.",
        );
      }
      log("Stash local changes (incl. untracked scripts)");
      run('git stash push -u -m "production-deploy auto-stash"');
      stashed = true;
    }

    log("git pull origin main");
    run("git pull origin main");
  } else {
    console.log("Skipping git pull (--skip-pull)");
  }

  console.log(
    `HEAD after pull: ${runCapture("git rev-parse --short HEAD")} — ${runCapture("git log -1 --oneline")}`,
  );

  stopApp();
  sleepSeconds(2);

  const preserved = preserveCurrentRelease();

  try {
    log("npm run build");
    run("npm run build");
  } catch (err) {
    console.error("Build failed — restoring previous release.");
    if (preserved) restorePreviousRelease();
    try {
      startApp();
    } catch (startErr) {
      console.error("Could not restart previous release:", startErr);
    }
    throw err;
  }

  try {
    migrate();
  } catch (err) {
    console.error("Migrate failed — restoring previous release.");
    if (preserved) restorePreviousRelease();
    try {
      startApp();
    } catch (startErr) {
      console.error("Could not restart previous release:", startErr);
    }
    throw err;
  }

  try {
    run("npx tsx scripts/ensure-unset-priority-data.ts");
  } catch {
    console.warn("ensure-unset-priority-data skipped (optional).");
  }

  startApp();

  // Give the server a moment to listen
  await new Promise((r) => setTimeout(r, 3000));
  const ok = await healthCheck();

  if (!ok) {
    console.error("Health check failed — restoring previous release.");
    stopApp();
    sleepSeconds(2);
    if (preserved) restorePreviousRelease();
    try {
      startApp();
    } catch (startErr) {
      console.error("Could not restart previous release:", startErr);
    }
    process.exitCode = 1;
  }

  log("Done");
  console.log(
    JSON.stringify(
      {
        ok,
        preservedPrevious: preserved,
        stashed,
        stashHint: stashed
          ? "Local WIP was stashed. Restore with: git stash pop"
          : null,
        head: runCapture("git log -1 --oneline"),
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
