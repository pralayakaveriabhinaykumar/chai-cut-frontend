import { isIP } from 'node:net'

/**
 * The visitor's address once Cloudflare is in front (spec 015 T070, docs/cloudflare-015.md).
 * Behind Cloudflare, Railway's X-Real-IP is a Cloudflare edge address, shared by thousands of
 * visitors: the sign-in limits per address would lock out everyone on that edge. Cloudflare sends
 * the visitor's own address in CF-Connecting-IP; it is believed ONLY when the request really came
 * from a Cloudflare address (anyone reaching Railway directly could write that header).
 *
 * Switch BEHIND_CLOUDFLARE=on (set it when the DNS goes orange); unset = today's address exactly.
 * Cloudflare's ranges: https://www.cloudflare.com/ips/ (check before switching on; they rarely change).
 */
const V4 = ['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22']
const V6 = ['2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32']

function v4ToBig(ip: string): bigint {
  return ip.split('.').reduce((n, p) => (n << BigInt(8)) + BigInt(Number(p)), BigInt(0))
}
function v6ToBig(ip: string): bigint {
  let s = ip.toLowerCase()
  // an IPv4 tail (::ffff:1.2.3.4) as two groups
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (tail) {
    const n = Number(v4ToBig(tail[1]))
    s = s.slice(0, -tail[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`
  }
  const [head, rest] = s.split('::')
  const a = head ? head.split(':') : []
  const b = rest !== undefined && rest !== '' ? rest.split(':') : []
  const groups = rest === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill('0'), ...b]
  return groups.reduce((n, g) => (n << BigInt(16)) + BigInt(parseInt(g || '0', 16)), BigInt(0))
}
const inRange = (ip: bigint, bits: number, cidr: string, toBig: (s: string) => bigint) => {
  const [base, len] = cidr.split('/')
  const shift = BigInt(bits - Number(len))
  return ip >> shift === toBig(base) >> shift
}

export function isCloudflareIp(ip: string): boolean {
  const v = isIP(ip)
  if (v === 4) { const n = v4ToBig(ip); return V4.some(c => inRange(n, 32, c, v4ToBig)) }
  if (v === 6) { const n = v6ToBig(ip); return V6.some(c => inRange(n, 128, c, v6ToBig)) }
  return false
}

/** The visitor's address; `flag` is BEHIND_CLOUDFLARE */
export function visitorIp(headers: Headers | null | undefined, flag: string | undefined = process.env.BEHIND_CLOUDFLARE): string {
  const today = headers?.get('x-real-ip')?.trim() || headers?.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (flag !== 'on' || !headers) return today
  const cf = headers.get('cf-connecting-ip')?.trim() ?? ''
  if (!cf || !isIP(cf)) return today
  return isCloudflareIp(today) ? cf : today
}
