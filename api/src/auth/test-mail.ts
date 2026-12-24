// Test-only dependency for the Better Auth emailOTP callback. No routes or transport.
export function createTestMailbox() {
  if (process.env.NODE_ENV !== 'test') throw new Error('Test mail disabled');
  const inbox = new Map<string, string>();
  return {
    async sendVerificationOTP({ email, otp }: { email: string; otp: string }) {
      inbox.set(email, otp);
    },
    take(email: string) {
      const otp = inbox.get(email);
      inbox.delete(email);
      return otp;
    },
  };
}
