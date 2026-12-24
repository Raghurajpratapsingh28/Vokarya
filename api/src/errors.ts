export function failure(statusCode: number, code: string) {
  return Object.assign(new Error(code), { statusCode, publicCode: code });
}
export function required<T>(value: T | undefined): T {
  if (value === undefined) throw failure(404, 'not_found');
  return value;
}
