const { getDatabase } = require('../db/client.cjs');
const { AppError } = require('../utils/errors.cjs');
const {
  parkHeldSale,
  listHeldSales,
  deleteHeldSale,
} = require('../services/held-sales.service.cjs');

function getSessionActor(sessionStore) {
  const session = sessionStore?.getSession?.();
  if (!session || !session.accountId || !session.email) {
    throw new AppError('UNAUTHORIZED', 'Authenticated session actor is required.');
  }
  return {
    actorId: session.accountId,
    actorName: session.email,
  };
}

function registerHeldSalesIpc({ registerIpc, sessionStore }) {
  registerIpc('poshak:held-sales:list', {}, async () => {
    const { prisma } = getDatabase();
    return listHeldSales(prisma);
  });

  registerIpc('poshak:held-sales:park', {}, async (input) => {
    const { prisma } = getDatabase();
    return parkHeldSale(prisma, input, getSessionActor(sessionStore));
  });

  registerIpc('poshak:held-sales:delete', {}, async (input) => {
    const { prisma } = getDatabase();
    return deleteHeldSale(prisma, input);
  });
}

module.exports = { registerHeldSalesIpc };
