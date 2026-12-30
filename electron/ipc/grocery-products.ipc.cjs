const { getDatabase } = require('../db/client.cjs');
const { AppError } = require('../utils/errors.cjs');
const {
  listGroceryProducts,
  createGroceryProduct,
  updateGroceryProduct,
  getGroceryProductHistory,
} = require('../services/grocery-products.service.cjs');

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

function registerGroceryProductsIpc({ registerIpc, sessionStore }) {
  registerIpc('poshak:grocery-products:list', {}, async (input) => {
    const { prisma } = getDatabase();
    return listGroceryProducts(prisma, input ?? {});
  });

  registerIpc('poshak:grocery-products:create', {}, async (input) => {
    const { prisma } = getDatabase();
    return createGroceryProduct(prisma, input, getSessionActor(sessionStore));
  });

  registerIpc('poshak:grocery-products:update', {}, async (input) => {
    const { prisma } = getDatabase();
    return updateGroceryProduct(prisma, input, getSessionActor(sessionStore));
  });

  registerIpc('poshak:grocery-products:history', {}, async (input) => {
    const { prisma } = getDatabase();
    return getGroceryProductHistory(prisma, input);
  });
}

module.exports = { registerGroceryProductsIpc };
