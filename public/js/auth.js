import { get, post } from './api.js';

export const session = { user: null, accounts: [] };

export async function loadSession() {
  try {
    const d = await get('/auth/me');
    session.user = d.user; session.accounts = d.accounts;
  } catch {
    session.user = null; session.accounts = [];
  }
  return session.user;
}

export async function refreshAccounts() {
  const d = await get('/bank/accounts');
  session.accounts = d.accounts;
  return d.accounts;
}

export async function login(identifier, password) {
  const d = await post('/auth/login', { identifier, password });
  session.user = d.user; session.accounts = d.accounts;
}

export async function register(payload) {
  await post('/auth/register', payload);
  await loadSession();
}

export async function logout() {
  try { await post('/auth/logout'); } catch { /* 이미 로그아웃 */ }
  session.user = null; session.accounts = [];
}

export const primaryAccount = () => session.accounts[0] || null;
