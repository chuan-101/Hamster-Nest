export function miniWriteError(error: unknown, fallback: string) {
  return error && typeof error === 'object' && 'code' in error && error.code === 'HN001'
    ? 'Mini 维护中，本次请求未受理，也不会自动补发。'
    : fallback
}
