/**
 * Daily backup of the primary database (WPD_DB_LIVE) at 06:00 local time.
 *
 * Task Scheduler registration needs an elevated token on this machine, so the
 * production desktop starts this process at logon (HKCU Run:
 * TicketSystemV3-DatabaseBackup). If it starts after 06:00 and today's backup
 * has not run, it dumps immediately, then waits for the next 06:00.
 *
 * Usage:
 *   node scripts/db-backup-scheduler.cjs
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const pidFile = path.join(root, "logs", "db-backup-scheduler.pid");
const logFile = path.join(root, "logs", "db-backup.log");
const stampFile = path.join(root, "logs", "db-backup-last-success.txt");
const HOUR = 6;
const MINUTE = 0;

function log(line) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${line}\n`);
}

function isAlive(pid) {
  if (!pid || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquirePid() {
  fs.mkdirSync(path.dirname(pidFile), { recursive: true });
  if (fs.existsSync(pidFile)) {
    const existing = Number(fs.readFileSync(pidFile, "utf8").trim());
    if (isAlive(existing)) {
      console.log(`Backup scheduler already running (pid ${existing}).`);
      process.exit(0);
    }
  }
  fs.writeFileSync(pidFile, String(process.pid));
}

function releasePid() {
  try {
    if (!fs.existsSync(pidFile)) return;
    if (Number(fs.readFileSync(pidFile, "utf8").trim()) !== process.pid) return;
    fs.unlinkSync(pidFile);
  } catch {
    /* ignore */
  }
}

function atBackupTime(day) {
  const at = new Date(day);
  at.setHours(HOUR, MINUTE, 0, 0);
  return at;
}

function nextRun(from = new Date()) {
  const next = atBackupTime(from);
  if (next <= from) next.setDate(next.getDate() + 1);
  return next;
}

function alreadyRanToday() {
  if (!fs.existsSync(stampFile)) return false;
  const when = new Date(fs.readFileSync(stampFile, "utf8").trim());
  if (Number.isNaN(when.getTime())) return false;
  return when >= atBackupTime(new Date());
}

function runBackup() {
  return new Promise((resolve) => {
    log("Starting database backup.");
    const child = spawn(process.execPath, [path.join(__dirname, "db-backup.cjs")], {
      cwd: root,
      windowsHide: true,
    });
    const chunks = [];
    const collect = (buf) => chunks.push(buf);
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.on("error", (error) => {
      log(`Database backup failed to start: ${error.message}`);
      resolve(1);
    });
    child.on("exit", (code) => {
      const output = Buffer.concat(chunks).toString("utf8").trim();
      if (output) log(output);
      if (code === 0) {
        fs.writeFileSync(stampFile, new Date().toISOString());
        log("Database backup succeeded.");
      } else {
        log(`Database backup failed (exit ${code ?? "unknown"}).`);
      }
      resolve(code ?? 1);
    });
  });
}

function scheduleNext() {
  const when = nextRun();
  const delay = Math.max(1000, when.getTime() - Date.now());
  log(`Next backup at ${when.toString()}.`);
  setTimeout(async () => {
    await runBackup();
    scheduleNext();
  }, delay);
}

async function main() {
  acquirePid();
  process.on("SIGINT", () => {
    releasePid();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    releasePid();
    process.exit(0);
  });
  log(
    `Backup scheduler started (pid ${process.pid}). Daily at ${String(HOUR).padStart(2, "0")}:${String(MINUTE).padStart(2, "0")} local.`,
  );

  const now = new Date();
  if (now >= atBackupTime(now) && !alreadyRanToday()) {
    await runBackup();
  }
  scheduleNext();
}

void main();
