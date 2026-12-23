/**
 * Twice-daily backup of the primary database (WPD_DB_LIVE) at 12:00 and 18:00
 * local time.
 *
 * Task Scheduler registration needs an elevated token on this machine, so the
 * production desktop starts this process at logon (HKCU Run:
 * TicketSystemV3-DatabaseBackup). A slot that already passed today and has not
 * succeeded yet is dumped on startup, then the process waits for the next slot.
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
const SLOTS = [
  { hour: 12, minute: 0 },
  { hour: 18, minute: 0 },
];

function log(line) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${line}\n`);
}

function slotKey(slot) {
  return `${String(slot.hour).padStart(2, "0")}:${String(slot.minute).padStart(2, "0")}`;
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

function atSlot(day, slot) {
  const at = new Date(day);
  at.setHours(slot.hour, slot.minute, 0, 0);
  return at;
}

function readStamps() {
  if (!fs.existsSync(stampFile)) return {};
  const raw = fs.readFileSync(stampFile, "utf8").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    /* legacy single timestamp */
  }
  return {};
}

function writeStamps(stamps) {
  fs.mkdirSync(path.dirname(stampFile), { recursive: true });
  fs.writeFileSync(stampFile, JSON.stringify(stamps));
}

function slotRanToday(stamps, slot, now = new Date()) {
  const raw = stamps[slotKey(slot)];
  if (!raw) return false;
  const when = new Date(raw);
  if (Number.isNaN(when.getTime())) return false;
  return when >= atSlot(now, slot);
}

function nextRun(from = new Date()) {
  const upcoming = SLOTS.map((slot) => {
    const at = atSlot(from, slot);
    if (at <= from) at.setDate(at.getDate() + 1);
    return at;
  });
  upcoming.sort((a, b) => a.getTime() - b.getTime());
  return upcoming[0];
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
      if (code === 0) log("Database backup succeeded.");
      else log(`Database backup failed (exit ${code ?? "unknown"}).`);
      resolve(code ?? 1);
    });
  });
}

function markSlot(slot) {
  const stamps = readStamps();
  stamps[slotKey(slot)] = new Date().toISOString();
  writeStamps(stamps);
}

function scheduleNext() {
  const when = nextRun();
  const delay = Math.max(1000, when.getTime() - Date.now());
  const slot = SLOTS.find(
    (item) => item.hour === when.getHours() && item.minute === when.getMinutes(),
  );
  log(`Next backup at ${when.toString()}.`);
  setTimeout(async () => {
    const code = await runBackup();
    if (code === 0 && slot) markSlot(slot);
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
    `Backup scheduler started (pid ${process.pid}). Daily at ${SLOTS.map(slotKey).join(" and ")} local.`,
  );

  const now = new Date();
  const stamps = readStamps();
  for (const slot of SLOTS) {
    if (now < atSlot(now, slot) || slotRanToday(stamps, slot, now)) continue;
    const code = await runBackup();
    if (code === 0) markSlot(slot);
  }
  scheduleNext();
}

void main();
