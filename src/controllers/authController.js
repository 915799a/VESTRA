'use strict';

function createAuthController({ auth, bank }) {
  return {
    register: async ({ body, ip }) => {
      const r = await auth.register(body, { ip });
      return { status: 201, body: { user: r.user, account: r.account }, setSession: r.session };
    },
    login: async ({ body, ip }) => {
      const r = await auth.login(body, { ip });
      const accounts = await bank.getAccounts(r.user);
      return { body: { user: r.user, accounts }, setSession: r.session };
    },
    logout: async ({ sessionToken }) => {
      await auth.logout(sessionToken);
      return { body: { loggedOut: true }, clearSession: true };
    },
    me: async ({ user }) => ({ body: { user, accounts: await bank.getAccounts(user) } }),
    changePassword: async ({ body, user, sessionToken }) => {
      await auth.changePassword(user, body, sessionToken);
      return { body: { changed: true } };
    },
  };
}

module.exports = { createAuthController };
