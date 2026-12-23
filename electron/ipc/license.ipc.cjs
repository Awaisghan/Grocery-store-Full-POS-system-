const { z } = require('zod');
const { getDatabase } = require('../db/client.cjs');
const { getLicenseStatus, activateLicense } = require('../services/license.service.cjs');

const activateSchema = z
  .object({
    key: z.string().trim().min(10).max(600),
  })
  .strict();

function registerLicenseIpc({ registerIpc }) {
  registerIpc(
    'poshak:license:status',
    { requireAuth: false },
    async () => {
      const { prisma } = getDatabase();
      return getLicenseStatus(prisma);
    },
  );

  registerIpc(
    'poshak:license:activate',
    { requireAuth: false, schema: activateSchema },
    async (input) => {
      const { prisma } = getDatabase();
      return activateLicense(prisma, input);
    },
  );
}

module.exports = { registerLicenseIpc };
