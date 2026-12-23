const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const { execSync } = require('child_process');
const { AppError } = require('../utils/errors.cjs');

// Embedded Ed25519 PUBLIC KEY only — private signing key stays strictly with Awais Ghani.
const LICENSE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAAp0tPv/y1tbddNvxgmKt/gv0N3wKaFsMdtU6xGfiUpY=
-----END PUBLIC KEY-----`;

const DEVELOPER_INFO = Object.freeze({
  developerName: 'Awais Ghani',
  developerWebsite: 'www.codxpy.com',
  developerWhatsapp: '03159352386',
  monthlyFeeDisplay: 'PKR 3,000 / month',
});

const LICENSE_KEY_SETTING = 'license.key';
const LICENSE_LAST_SEEN_SETTING = 'license.lastSeenUtc';
const CLOCK_ROLLBACK_TOLERANCE_MS = 24 * 60 * 60 * 1000; // 24 hours tolerance for DST/minor drift

let cachedMachineId = null;

function readRawHardwareGuid() {
  try {
    if (process.platform === 'win32') {
      const out = execSync(
        'reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid',
        { encoding: 'utf8', timeout: 2500, windowsHide: true },
      );
      const match = /MachineGuid\s+REG_SZ\s+([^\r\n]+)/i.exec(out);
      if (match?.[1]?.trim()) return `win:${match[1].trim()}`;
    } else if (process.platform === 'darwin') {
      const out = execSync(
        'ioreg -rd1 -c IOPlatformExpertDevice',
        { encoding: 'utf8', timeout: 2500 },
      );
      const match = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out);
      if (match?.[1]?.trim()) return `mac:${match[1].trim()}`;
    } else if (fs.existsSync('/etc/machine-id')) {
      const raw = fs.readFileSync('/etc/machine-id', 'utf8').trim();
      if (raw) return `lin:${raw}`;
    }
  } catch {
    // Fallback below if OS command is unavailable
  }

  const cpuModel = os.cpus()?.[0]?.model ?? 'cpu';
  return `fallback:${process.platform}:${os.arch()}:${os.hostname()}:${cpuModel}`;
}

/**
 * Returns a deterministic, human-friendly Machine ID for this computer (e.g. "SAG-8F3A-219C").
 */
function getMachineId() {
  if (cachedMachineId) return cachedMachineId;
  const raw = readRawHardwareGuid();
  const hash = crypto
    .createHash('sha256')
    .update(`com.codxpy.sagrocery.v1::${raw}`)
    .digest('hex')
    .toUpperCase();
  cachedMachineId = `SAG-${hash.slice(0, 4)}-${hash.slice(4, 8)}`;
  return cachedMachineId;
}

function getTodayYmdInKarachi(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function parseYmdToUtcDayNumber(ymd) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd ?? '').trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    return null;
  }
  return Math.floor(dt.getTime() / (24 * 60 * 60 * 1000));
}

/**
 * Verifies an Ed25519-signed offline license key against the target Machine ID.
 * Format: SAG1.<base64url(payloadJson)>.<base64url(ed25519Signature)>
 */
function verifyLicenseKey(rawKey, expectedMachineId, publicKeyPem = LICENSE_PUBLIC_KEY_PEM) {
  const cleaned = String(rawKey ?? '').trim().replace(/\s+/g, '');
  const parts = cleaned.split('.');
  if (parts.length !== 3 || parts[0] !== 'SAG1') {
    return { valid: false, reason: 'Invalid license key format.' };
  }

  const [, payloadB64, sigB64] = parts;
  let payload;
  let sigBuf;
  try {
    const payloadJson = Buffer.from(payloadB64, 'base64url').toString('utf8');
    payload = JSON.parse(payloadJson);
    sigBuf = Buffer.from(sigB64, 'base64url');
  } catch {
    return { valid: false, reason: 'Malformed license key payload.' };
  }

  if (!payload || typeof payload !== 'object' || typeof payload.m !== 'string' || typeof payload.e !== 'string') {
    return { valid: false, reason: 'Incomplete license key payload.' };
  }

  if (parseYmdToUtcDayNumber(payload.e) === null) {
    return { valid: false, reason: 'Invalid expiry date inside license key.' };
  }

  let verified = false;
  try {
    verified = crypto.verify(
      null,
      Buffer.from(`SAG1.${payloadB64}`, 'utf8'),
      publicKeyPem,
      sigBuf,
    );
  } catch {
    verified = false;
  }

  if (!verified) {
    return { valid: false, reason: 'License key signature is invalid.' };
  }

  if (payload.m.toUpperCase() !== String(expectedMachineId).toUpperCase()) {
    return {
      valid: false,
      reason: `This key belongs to another PC (${payload.m}), not this Machine ID (${expectedMachineId}).`,
    };
  }

  return {
    valid: true,
    machineId: payload.m.toUpperCase(),
    expiresOn: payload.e,
    plan: typeof payload.p === 'string' ? payload.p : 'MONTHLY_3K',
  };
}

/**
 * Computes whether the 1st-to-3rd monthly renewal notification should display.
 * Shows ONLY on days 1, 2, and 3 of the license's expiry month (and while still active).
 */
function shouldShowRenewalNotice(todayYmd, expiresOnYmd) {
  const todayMonth = todayYmd.slice(0, 7);
  const expiryMonth = expiresOnYmd.slice(0, 7);
  const dayOfMonth = Number(todayYmd.slice(8, 10));
  return todayMonth === expiryMonth && dayOfMonth >= 1 && dayOfMonth <= 3 && todayYmd <= expiresOnYmd;
}

async function upsertRawAppSetting(prisma, key, value, description) {
  await prisma.appSetting.upsert({
    where: { key },
    update: { value },
    create: {
      key,
      value,
      valueType: 'string',
      category: 'license',
      description,
    },
  });
}

/**
 * Evaluates current offline license state, enforcing anti-clock-rollback and monthly expiry.
 */
async function getLicenseStatus(prisma, options = {}) {
  const machineId = options.machineId ?? getMachineId();
  const now = options.now instanceof Date ? options.now : new Date();
  const publicKeyPem = options.publicKeyPem ?? LICENSE_PUBLIC_KEY_PEM;
  const todayYmd = getTodayYmdInKarachi(now);

  const rows = await prisma.appSetting.findMany({
    where: { key: { in: [LICENSE_KEY_SETTING, LICENSE_LAST_SEEN_SETTING] } },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const storedKey = map.get(LICENSE_KEY_SETTING) ?? null;
  const lastSeenRaw = map.get(LICENSE_LAST_SEEN_SETTING) ?? null;

  // Anti-tamper clock rollback check
  if (lastSeenRaw) {
    const lastSeenMs = Date.parse(lastSeenRaw);
    if (!Number.isNaN(lastSeenMs) && now.getTime() + CLOCK_ROLLBACK_TOLERANCE_MS < lastSeenMs) {
      return {
        status: 'CLOCK_TAMPERED',
        isActive: false,
        machineId,
        expiresOn: null,
        daysRemaining: null,
        todayYmd,
        showRenewalNotice: false,
        message: 'Computer date/time appears to have been moved backwards. Please restore the correct system date.',
        ...DEVELOPER_INFO,
      };
    }
  }

  // Persist monotonically increasing lastSeenUtc
  if (!lastSeenRaw || Number.isNaN(Date.parse(lastSeenRaw)) || now.getTime() > Date.parse(lastSeenRaw)) {
    await upsertRawAppSetting(
      prisma,
      LICENSE_LAST_SEEN_SETTING,
      now.toISOString(),
      'Last observed system UTC timestamp for offline license clock verification.',
    );
  }

  if (!storedKey) {
    return {
      status: 'UNACTIVATED',
      isActive: false,
      machineId,
      expiresOn: null,
      daysRemaining: null,
      todayYmd,
      showRenewalNotice: false,
      message: 'Software activation required. Send your Machine ID to Awais Ghani to receive your activation key.',
      ...DEVELOPER_INFO,
    };
  }

  const check = verifyLicenseKey(storedKey, machineId, publicKeyPem);
  if (!check.valid) {
    return {
      status: 'INVALID',
      isActive: false,
      machineId,
      expiresOn: null,
      daysRemaining: null,
      todayYmd,
      showRenewalNotice: false,
      message: check.reason,
      ...DEVELOPER_INFO,
    };
  }

  const todayDay = parseYmdToUtcDayNumber(todayYmd);
  const expiryDay = parseYmdToUtcDayNumber(check.expiresOn);
  const daysRemaining = expiryDay - todayDay;

  if (daysRemaining < 0) {
    return {
      status: 'EXPIRED',
      isActive: false,
      machineId,
      expiresOn: check.expiresOn,
      daysRemaining,
      todayYmd,
      showRenewalNotice: false,
      message: `Monthly subscription expired on ${check.expiresOn}. Please enter your renewal key to continue.`,
      ...DEVELOPER_INFO,
    };
  }

  return {
    status: 'ACTIVE',
    isActive: true,
    machineId,
    expiresOn: check.expiresOn,
    daysRemaining,
    todayYmd,
    showRenewalNotice: shouldShowRenewalNotice(todayYmd, check.expiresOn),
    message: null,
    ...DEVELOPER_INFO,
  };
}

/**
 * Validates and persists a signed monthly renewal / activation key for this PC.
 */
async function activateLicense(prisma, input, options = {}) {
  const rawKey = String(input?.key ?? '').trim();
  if (!rawKey) {
    throw new AppError('VALIDATION_ERROR', 'Please paste your activation key.');
  }

  const machineId = options.machineId ?? getMachineId();
  const now = options.now instanceof Date ? options.now : new Date();
  const publicKeyPem = options.publicKeyPem ?? LICENSE_PUBLIC_KEY_PEM;
  const todayYmd = getTodayYmdInKarachi(now);

  const check = verifyLicenseKey(rawKey, machineId, publicKeyPem);
  if (!check.valid) {
    throw new AppError('INVALID_LICENSE_KEY', check.reason);
  }

  const todayDay = parseYmdToUtcDayNumber(todayYmd);
  const expiryDay = parseYmdToUtcDayNumber(check.expiresOn);
  if (expiryDay < todayDay) {
    throw new AppError(
      'EXPIRED_LICENSE_KEY',
      `This key already expired on ${check.expiresOn}. Please request a fresh renewal key.`,
    );
  }

  await upsertRawAppSetting(
    prisma,
    LICENSE_KEY_SETTING,
    rawKey.replace(/\s+/g, ''),
    'Signed offline license key for S.A Grocery Store POS.',
  );
  await upsertRawAppSetting(
    prisma,
    LICENSE_LAST_SEEN_SETTING,
    now.toISOString(),
    'Last observed system UTC timestamp for offline license clock verification.',
  );

  return getLicenseStatus(prisma, { machineId, now, publicKeyPem });
}

module.exports = {
  LICENSE_PUBLIC_KEY_PEM,
  DEVELOPER_INFO,
  getMachineId,
  verifyLicenseKey,
  shouldShowRenewalNotice,
  getLicenseStatus,
  activateLicense,
};
