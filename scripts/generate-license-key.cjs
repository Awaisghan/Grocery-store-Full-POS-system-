const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PRIVATE_KEY_PATH = path.resolve(__dirname, '..', '.license-private.pem');

function getDefaultNextThirdYmd(monthsAhead = 1) {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  let year = Number(parts.year);
  let month = Number(parts.month) + monthsAhead;
  while (month > 12) {
    month -= 12;
    year += 1;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-03`;
}

function main() {
  const machineIdArg = (process.argv[2] || '').trim().toUpperCase();
  const expiryArg = (process.argv[3] || '').trim();

  if (!machineIdArg || !/^SAG-[A-F0-9]{4}-[A-F0-9]{4}$/.test(machineIdArg)) {
    console.log('\nUsage:');
    console.log('  npm run license:keygen -- <MACHINE_ID> [EXPIRY_DATE or +Nm]');
    console.log('\nExamples:');
    console.log('  npm run license:keygen -- SAG-8F3A-219C              (expires on 3rd of next month)');
    console.log('  npm run license:keygen -- SAG-8F3A-219C +3m          (expires on 3rd, 3 months ahead)');
    console.log('  npm run license:keygen -- SAG-8F3A-219C 2027-03-03   (exact expiry date)\n');
    process.exit(1);
  }

  if (!fs.existsSync(PRIVATE_KEY_PATH)) {
    console.error(`ERROR: Private signing key not found at ${PRIVATE_KEY_PATH}`);
    process.exit(1);
  }

  let expiresOn;
  if (!expiryArg) {
    expiresOn = getDefaultNextThirdYmd(1);
  } else if (/^\+(\d+)m$/i.test(expiryArg)) {
    const months = Number(expiryArg.slice(1, -1));
    expiresOn = getDefaultNextThirdYmd(months);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(expiryArg)) {
    expiresOn = expiryArg;
  } else {
    console.error(`Invalid expiry argument "${expiryArg}". Use YYYY-MM-DD or +Nm (e.g. +1m, +3m).`);
    process.exit(1);
  }

  const privateKeyPem = fs.readFileSync(PRIVATE_KEY_PATH, 'utf8');
  const payload = {
    m: machineIdArg,
    e: expiresOn,
    p: 'MONTHLY_3K',
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(`SAG1.${payloadB64}`, 'utf8'), privateKeyPem);
  const key = `SAG1.${payloadB64}.${sig.toString('base64url')}`;

  console.log('\n==============================================================');
  console.log('  S.A GROCERY STORE POS — SIGNED MONTHLY RENEWAL KEY');
  console.log('==============================================================');
  console.log(`  Machine ID : ${machineIdArg}`);
  console.log(`  Valid Until: ${expiresOn} (3rd of month)`);
  console.log('--------------------------------------------------------------');
  console.log(`\n${key}\n`);
  console.log('--------------------------------------------------------------');
  console.log('WhatsApp Message to send to client:');
  console.log(`Assalam-o-Alaikum, aap ki S.A Grocery Store POS ki renewal key (${expiresOn} tak):\n\n${key}\n\nSoftware mein paste kar ke Activate daba dein. Shukriya — Awais Ghani (www.codxpy.com)`);
  console.log('==============================================================\n');
}

main();
