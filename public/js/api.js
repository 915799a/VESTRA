export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** 서버 API 호출. 실패하면 ApiError(서버가 준 한국어 메시지 포함)를 던진다. */
export async function api(method, path, { body, idempotencyKey, query } = {}) {
  const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v != null))}` : '';
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  let res;
  try {
    res = await fetch(`/api/v1${path}${qs}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'NETWORK', '서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요. (무료 서버는 잠들어 있다가 깨어나는 데 1분쯤 걸려요)');
  }
  let json = null;
  try { json = await res.json(); } catch { /* 본문 없음 */ }
  if (!res.ok || !json || json.success === false) {
    const err = json && json.error ? json.error : {};
    if (res.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/register') && !path.startsWith('/admin/login')) {
      window.dispatchEvent(new CustomEvent('vestra:unauthorized'));
    }
    throw new ApiError(res.status, err.code || 'ERROR', err.message || `요청에 실패했습니다. (${res.status})`);
  }
  return json.data;
}

export const get = (path, query) => api('GET', path, { query });
export const post = (path, body, idempotencyKey) => api('POST', path, { body: body || {}, idempotencyKey });
