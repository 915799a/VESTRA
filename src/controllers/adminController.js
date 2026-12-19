'use strict';

function flat(q) {
  const out = {};
  for (const [k, v] of Object.entries(q || {})) if (typeof v === 'string') out[k] = v;
  return out;
}

/** 관리자 API 컨트롤러. ctx.user = 로그인한 관리자 */
function createAdminController({ admin, world }) {
  return {
    login: async ({ body, ip }) => {
      const r = await admin.login(body, { ip });
      return { body: { admin: r.admin }, setSession: r.session };
    },
    logout: async ({ sessionToken, user, ip }) => {
      await admin.logout(sessionToken, user, ip);
      return { body: { loggedOut: true }, clearSession: true };
    },
    me: async ({ user }) => ({ body: { admin: user, paused: await world.isPaused({ fresh: true }) } }),
    changePassword: async ({ user, body, sessionToken, ip }) => {
      await admin.changePassword(user, body, sessionToken, ip);
      return { body: { changed: true } };
    },
    dashboard: async ({ user }) => ({ body: await admin.dashboard(user) }),
    pause: async ({ user, ip }) => ({ body: await admin.setPaused(user, true, ip) }),
    resume: async ({ user, ip }) => ({ body: await admin.setPaused(user, false, ip) }),
    reset: async ({ user, body, ip }) => ({ body: await admin.resetAll(user, body, ip) }),
    resetKeepAccounts: async ({ user, body, ip }) => ({ body: await admin.resetKeepAccounts(user, body, ip) }),
    users: async ({ user, query }) => ({ body: await admin.users(user, flat(query)) }),
    userStatus: async ({ user, params, body, ip }) => ({ body: await admin.setUserStatus(user, params.id, body, ip) }),
    market: async ({ user }) => ({ body: await admin.marketOverview(user) }),
    updateSettings: async ({ user, body, ip }) => ({ body: await admin.updateSettings(user, body, ip) }),
    listingStatus: async ({ user, params, body, ip }) => ({ body: await admin.setListingStatus(user, params.ticker, body, ip) }),
    refreshLiquidity: async ({ user, ip }) => ({ body: await admin.refreshLiquidity(user, ip) }),
    verifyLedger: async ({ user, ip }) => ({ body: await admin.verifyLedger(user, ip) }),
    auditLogs: async ({ user, query }) => ({ body: await admin.auditLogs(user, flat(query)) }),
  };
}

module.exports = { createAdminController };
