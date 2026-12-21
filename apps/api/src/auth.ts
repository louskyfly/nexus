import { SignJWT, jwtVerify, createRemoteJWKSet } from 'jose';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config, isSpace, nameFor, type SpaceId } from './config.js';
import { HttpError } from './http-error.js';

const secret = new TextEncoder().encode(config.sessionSecret);

export type AuthUser = {
  sub: string;
  space: SpaceId;
  name: string;
  mode: 'dev' | 'prod' | 'firebase';
};

const jwks = config.firebaseProjectId
  ? createRemoteJWKSet(
      new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
    )
  : null;

export async function issueSessionToken(
  space: SpaceId,
  name: string,
  mode: 'dev' | 'prod' | 'firebase' = 'dev',
): Promise<string> {
  return new SignJWT({ space, name, mode })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(`${mode}:${space}`)
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(secret);
}

export async function sessionFor(space: SpaceId, name: string, mode: 'dev' | 'prod' | 'firebase') {
  return {
    token: await issueSessionToken(space, name, mode),
    mediaKey: signMedia(space),
    space,
    name,
    mode,
  };
}

export function signMedia(space: SpaceId, ttlHours = config.mediaTtlHours): string {
  const exp = Date.now() + ttlHours * 3_600_000;
  const payload = `${space}.${exp}`;
  const sig = createHmac('sha256', config.sessionSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyMedia(key: string | undefined): SpaceId | null {
  if (!key) return null;
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  const [space, expRaw, sig] = parts;
  if (!isSpace(space)) return null;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  const payload = `${space}.${expRaw}`;
  const expected = createHmac('sha256', config.sessionSecret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return space;
}

export async function devLogin(space: unknown, password: unknown) {
  if (config.authMode === 'firebase') {
    throw new HttpError(400, 'Authentification Firebase active : utilise la connexion Firebase.');
  }
  if (!isSpace(space) || typeof password !== 'string') {
    throw new HttpError(400, 'Espace ou mot de passe invalide.');
  }
  const expected = config.passwords[space];
  const given = Buffer.from(password);
  const known = Buffer.from(expected);
  const ok = given.length === known.length && timingSafeEqual(given, known);
  if (!ok) throw new HttpError(401, 'Mot de passe incorrect.');

  return sessionFor(space, nameFor(space), config.authMode === 'prod' ? 'prod' : 'dev');
}

export async function devAutologin(space: unknown) {
  if (!config.devAutologin) throw new HttpError(404, 'Indisponible.');
  if (!isSpace(space)) throw new HttpError(400, 'Espace invalide.');
  return sessionFor(space, nameFor(space), 'dev');
}

export async function verifyFirebaseToken(
  idToken: string,
): Promise<{ uid: string; space: SpaceId; name: string } | null> {
  if (!jwks || !config.firebaseProjectId) return null;
  try {
    const { payload } = await jwtVerify(idToken, jwks, {
      issuer: `https://securetoken.google.com/${config.firebaseProjectId}`,
      audience: config.firebaseProjectId,
    });
    const claims = payload as Record<string, unknown>;
    const list = Array.isArray(claims.spaces) ? claims.spaces : [];
    const single = claims.space;
    let space: SpaceId | undefined = list.find(isSpace) ?? (isSpace(single) ? single : undefined);

    if (!space) {
      const email = String(claims.email ?? '').toLowerCase();
      if (config.firebaseEmails.papa && email === config.firebaseEmails.papa) space = 'papa';
      else if (config.firebaseEmails.lucas && email === config.firebaseEmails.lucas) space = 'lucas';
    }
    if (!space) return null;
    const name =
      typeof claims.name === 'string'
        ? claims.name
        : typeof claims.displayName === 'string'
          ? claims.displayName
          : nameFor(space);
    return { uid: String(payload.sub ?? ''), space, name };
  } catch {
    return null;
  }
}

export async function authenticate(raw: string | undefined): Promise<AuthUser | null> {
  if (!raw) return null;
  const token = raw.startsWith('Bearer ') ? raw.slice(7).trim() : raw.trim();
  if (!token) return null;

  try {
    if (config.authMode === 'firebase') {
      const verified = await verifyFirebaseToken(token);
      if (verified) {
        return { sub: verified.uid, space: verified.space, name: verified.name, mode: 'firebase' };
      }
      // Sinon : jeton de session Nexus émis après vérification Firebase.
    }

    const { payload } = await jwtVerify(token, secret);
    if (!isSpace(payload.space)) return null;
    return {
      sub: String(payload.sub ?? ''),
      space: payload.space,
      name: typeof payload.name === 'string' ? payload.name : nameFor(payload.space),
      mode: payload.mode === 'firebase' ? 'firebase' : payload.mode === 'prod' ? 'prod' : 'dev',
    };
  } catch {
    return null;
  }
}
