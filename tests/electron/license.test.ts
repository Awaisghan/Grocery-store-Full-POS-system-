import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { initDatabase, closeDatabase } = require('../../electron/db/client.cjs');
const { seedDefaultSettings } = require('../../electron/db/seed.cjs');
const {
  getLicenseStatus,
  activateLicense,
  shouldShowRenewalNotice,
} = require('../../electron/services/license.service.cjs');

const PROJECT_MIGRATIONS_DIR = path.resolve('prisma/migrations');

function makeTestKeypair() {
  return crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function signTestKey(privateKeyPem: string, machineId: string, expiresOn: string) {
  const payloadB64 = Buffer.from(
    JSON.stringify({ m: machineId, e: expiresOn, p: 'MONTHLY_3K' }),
    'utf8',
  ).toString('base64url');
  const sig = crypto.sign(null, Buffer.from(`SAG1.${payloadB64}`, 'utf8'), privateKeyPem);
  return `SAG1.${payloadB64}.${sig.toString('base64url')}`;
}

describe('Offline Monthly License System (Ed25519, Machine-Locked, 1st–3rd Notice, Anti-Tamper)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await closeDatabase();
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  async function setupDb() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-grocery-license-'));
    tempDirs.push(root);
    const { prisma } = await initDatabase({
      dbFile: path.join(root, 'data', 'sa-grocery.db'),
      migrationsDir: PROJECT_MIGRATIONS_DIR,
      backupsDir: path.join(root, 'backups'),
      appVersion: '0.1.0',
    });
    await seedDefaultSettings(prisma);
    return prisma;
  }

  it('enforces activation, machine lock, forged-key block, 1st–3rd notice window, expiry, and clock rollback', async () => {
    const prisma = await setupDb();
    const { publicKey, privateKey } = makeTestKeypair();
    const machineId = 'SAG-A1B2-C3D4';

    // 1. Fresh install is UNACTIVATED and includes developer WhatsApp 03159352386
    const initial = await getLicenseStatus(prisma, {
      machineId,
      now: new Date('2027-01-10T10:00:00.000Z'),
      publicKeyPem: publicKey,
    });
    expect(initial.status).toBe('UNACTIVATED');
    expect(initial.isActive).toBe(false);
    expect(initial.machineId).toBe(machineId);
    expect(initial.developerWhatsapp).toBe('03159352386');

    // 2. Reject key signed for a different PC
    const otherPcKey = signTestKey(privateKey, 'SAG-9999-8888', '2027-02-03');
    await expect(
      activateLicense(prisma, { key: otherPcKey }, { machineId, now: new Date('2027-01-10T10:00:00.000Z'), publicKeyPem: publicKey }),
    ).rejects.toThrow('another PC');

    // 3. Reject forged / tampered key
    const validKey = signTestKey(privateKey, machineId, '2027-02-03');
    const tamperedKey = `${validKey.slice(0, -4)}AAAA`;
    await expect(
      activateLicense(prisma, { key: tamperedKey }, { machineId, now: new Date('2027-01-10T10:00:00.000Z'), publicKeyPem: publicKey }),
    ).rejects.toThrow('signature is invalid');

    // 4. Activate valid key expiring 2027-02-03
    const activated = await activateLicense(
      prisma,
      { key: validKey },
      { machineId, now: new Date('2027-01-10T10:00:00.000Z'), publicKeyPem: publicKey },
    );
    expect(activated.status).toBe('ACTIVE');
    expect(activated.isActive).toBe(true);
    expect(activated.expiresOn).toBe('2027-02-03');
    expect(activated.showRenewalNotice).toBe(false);

    // 5. Renewal notice appears ONLY on 1st, 2nd, 3rd of expiry month (NOT Jan 31!)
    expect(shouldShowRenewalNotice('2027-01-31', '2027-02-03')).toBe(false);
    expect(shouldShowRenewalNotice('2027-02-01', '2027-02-03')).toBe(true);
    expect(shouldShowRenewalNotice('2027-02-02', '2027-02-03')).toBe(true);
    expect(shouldShowRenewalNotice('2027-02-03', '2027-02-03')).toBe(true);
    expect(shouldShowRenewalNotice('2027-02-04', '2027-02-03')).toBe(false);

    const onFeb2 = await getLicenseStatus(prisma, {
      machineId,
      now: new Date('2027-02-02T09:00:00.000Z'),
      publicKeyPem: publicKey,
    });
    expect(onFeb2.status).toBe('ACTIVE');
    expect(onFeb2.showRenewalNotice).toBe(true);

    // 6. On Feb 4 (after 3rd), license expires and locks
    const onFeb4 = await getLicenseStatus(prisma, {
      machineId,
      now: new Date('2027-02-04T09:00:00.000Z'),
      publicKeyPem: publicKey,
    });
    expect(onFeb4.status).toBe('EXPIRED');
    expect(onFeb4.isActive).toBe(false);

    // 7. Rolling back system clock to Jan 20 triggers CLOCK_TAMPERED
    const rolledBack = await getLicenseStatus(prisma, {
      machineId,
      now: new Date('2027-01-20T09:00:00.000Z'),
      publicKeyPem: publicKey,
    });
    expect(rolledBack.status).toBe('CLOCK_TAMPERED');
    expect(rolledBack.isActive).toBe(false);
  });
});
