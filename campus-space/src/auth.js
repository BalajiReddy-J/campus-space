import crypto from 'node:crypto';

const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin@Campus2026';

const DEFAULT_HOD_PASSWORDS = {
  CSE: process.env.HOD_PASSWORD_CSE || 'HodCse@2026',
  ECE: process.env.HOD_PASSWORD_ECE || 'HodEce@2026',
  ME: process.env.HOD_PASSWORD_ME || 'HodMe@2026',
  CIVIL: process.env.HOD_PASSWORD_CIVIL || 'HodCivil@2026',
  MBA: process.env.HOD_PASSWORD_MBA || 'HodMba@2026',
  ISE: process.env.HOD_PASSWORD_ISE || 'HodIse@2026',
};

// Ephemeral secret if SESSION_SECRET is not provided in env
const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const COOKIE_NAME = 'campus_space_session';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies role ('hod' | 'admin') against its dedicated password.
 * For HOD, verifies against the individual department's password.
 */
export function verifyCredentials(role, password, departmentCode = '') {
  if (!password || typeof password !== 'string') return false;
  if (role === 'hod') {
    const dept = String(departmentCode).trim().toUpperCase();
    const expected =
      DEFAULT_HOD_PASSWORDS[dept] ||
      process.env.HOD_PASSWORD ||
      `Hod${dept}@2026`;
    return safeEqual(password, expected);
  }
  if (role === 'admin') {
    return safeEqual(password, DEFAULT_ADMIN_PASSWORD);
  }
  return false;
}

export function signSessionToken(payload) {
  const data = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  if (!safeEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!['hod', 'admin'].includes(parsed.role)) return null;
    return {
      role: parsed.role,
      department_code: parsed.department_code || null,
    };
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

export function getSessionFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const cookieToken = cookies[COOKIE_NAME];
  if (cookieToken) {
    return verifySessionToken(cookieToken);
  }
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return verifySessionToken(auth.slice(7).trim());
  }
  return null;
}

export function buildSessionCookie(token) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}`;
}

export function buildClearSessionCookie() {
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}
