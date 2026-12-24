import { createHmac } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { bearer, emailOTP } from 'better-auth/plugins';
import type { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '@better-auth/prisma-adapter';
import type { SecurityConfig } from '../config.ts';
import { failure } from '../errors.ts';
import { createTransport } from 'nodemailer';

type Mailer = { sendVerificationOTP(input: { email: string; otp: string }): Promise<void> };
const timestamps = { createdAt: 'created_at', updatedAt: 'updated_at' };
const expiry = { ...timestamps, expiresAt: 'expires_at' };

export function createIdentity(db: PrismaClient, config: SecurityConfig, testMail?: Mailer) {
  if (testMail && (process.env.NODE_ENV !== 'test' || config.production || config.smtp))
    throw Error('Test mail disabled');
  const smtp = config.smtp;
  const relay =
    smtp &&
    createTransport({
      host: smtp.host,
      port: 465,
      secure: true,
      auth: { user: smtp.user, pass: smtp.pass },
      tls: { minVersion: 'TLSv1.2' },
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  const mac = (purpose: string, value: string) =>
    createHmac('sha256', config.secret).update(purpose).update(value).digest('hex');
  const auth = betterAuth({
    database: prismaAdapter(db, { provider: 'postgresql', transaction: true }),
    secret: config.secret,
    baseURL: 'https://identity.invalid',
    advanced: { database: { generateId: 'uuid' }, ipAddress: { disableIpTracking: true } },
    logger: { disabled: true },
    telemetry: { enabled: false },
    user: { modelName: 'users', fields: { ...timestamps, emailVerified: 'email_verified' } },
    session: {
      modelName: 'sessions',
      fields: { ...expiry, userId: 'user_id', ipAddress: 'ip_address', userAgent: 'user_agent' },
      cookieCache: { enabled: false },
      expiresIn: 604800,
      updateAge: 86400,
    },
    account: {
      modelName: 'accounts',
      fields: {
        ...timestamps,
        userId: 'user_id',
        accountId: 'account_id',
        providerId: 'provider_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
      },
    },
    verification: { modelName: 'verifications', fields: expiry, storeIdentifier: 'hashed' },
    plugins: [
      bearer({ requireSignature: true }),
      emailOTP({
        otpLength: 8,
        expiresIn: 300,
        allowedAttempts: 3,
        resendStrategy: 'rotate',
        storeOTP: { hash: async (otp) => mac('otp:', otp) },
        async sendVerificationOTP({ email, otp }) {
          if (testMail) return testMail.sendVerificationOTP({ email, otp });
          if (!relay || !smtp) throw failure(503, 'mail_unavailable');
          await relay.sendMail({
            from: smtp.from,
            to: email,
            subject: 'AI Pendant sign-in',
            text: `Your sign-in code is ${otp}. It expires in five minutes. Do not share this code.`,
          });
        },
      }),
    ],
  });
  async function authenticate(authorization: string | undefined, refresh = false) {
    if (!authorization || !/^Bearer [A-Za-z0-9%+/_=.-]{30,512}$/.test(authorization))
      throw failure(401, 'unauthorized');
    const result = await auth.api.getSession({
      headers: new Headers({ authorization }),
      query: { disableRefresh: !refresh, disableCookieCache: true },
    });
    if (!result?.user.emailVerified) throw failure(401, 'unauthorized');
    const { session, user } = result;
    const active = await db.users.findUnique({
      where: { id: user.id, deletion_requested_at: null },
      select: { id: true },
    });
    if (!active) throw failure(401, 'unauthorized');
    return {
      userId: user.id,
      sessionId: session.id,
      expiresAt: session.expiresAt.toISOString(),
      createdAt: session.createdAt,
    };
  }
  return {
    authenticate,
    async send(input: string) {
      const email = input.toLowerCase();
      if (!testMail && !relay) throw failure(503, 'mail_unavailable');
      const limit =
        await db.$executeRaw`INSERT INTO otp_limits AS l VALUES(${mac('delivery:', email)},now(),now(),1)
        ON CONFLICT(bucket) DO UPDATE SET last_sent=now(),
        window_start=CASE WHEN l.window_start<=now()-interval '1 hour' THEN now() ELSE l.window_start END,
        deliveries=CASE WHEN l.window_start<=now()-interval '1 hour' THEN 1 ELSE l.deliveries+1 END
        WHERE l.last_sent<=now()-interval '60 seconds' AND (l.deliveries<5 OR l.window_start<=now()-interval '1 hour')`;
      if (!limit) throw failure(429, 'rate_limited');
      await db.otp_limits.deleteMany({
        where: { last_sent: { lt: new Date(Date.now() - 86400000) } },
      });
      try {
        await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
      } catch (e) {
        if ((e as { statusCode?: number }).statusCode === 400)
          throw failure(400, 'invalid_request');
        throw failure(503, 'mail_unavailable');
      }
    },
    async verify(email: string, otp: string) {
      const result = await auth.api
        .signInEmailOTP({ body: { email: email.toLowerCase(), otp }, returnHeaders: true })
        .catch((err: unknown) => {
          const status = (err as { statusCode?: number }).statusCode;
          if (status && status >= 400 && status < 500) throw failure(401, 'invalid_code');
          throw failure(503, 'auth_unavailable');
        });
      const token = result.headers.get('set-auth-token');
      if (!token) throw failure(503, 'auth_unavailable');
      const principal = await authenticate(`Bearer ${token}`);
      return { token, expiresAt: principal.expiresAt };
    },
  };
}
export type Identity = ReturnType<typeof createIdentity>;
export type Principal = Awaited<ReturnType<Identity['authenticate']>>;
