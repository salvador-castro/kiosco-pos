/**
 * Server startup hook. The VPS has no working IPv6 route, so Node's default "try IPv6
 * first" makes outbound calls (api.github.com for the updater) hang ~10 s and time out.
 * Prefer IPv4 to avoid that.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { setDefaultResultOrder } = await import('node:dns')
    setDefaultResultOrder('ipv4first')
  }
}
