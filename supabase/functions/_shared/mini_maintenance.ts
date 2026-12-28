// The DB raises HN001 only for a definitive rejection. Preserve network and
// authorization failures as-is, especially when a write may have succeeded.
export const miniRefusal = {
  code: 'MINI_MAINTENANCE',
  error: 'Mini 维护中，本次请求未受理，也不会自动补发。',
} as const

export function isMiniRefusal(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'HN001'
}

export function miniMcpRefusal() {
  return { isError: true, content: [{ type: 'text' as const, text: miniRefusal.error }] }
}
