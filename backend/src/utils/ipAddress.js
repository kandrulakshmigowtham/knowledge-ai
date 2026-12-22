import net from 'node:net';

// Address ranges a server-side fetch must never connect to: loopback, private networks,
// link-local (including cloud metadata at 169.254.169.254), multicast, reserved and
// documentation ranges, and IPv6 forms that can wrap an IPv4 address.
const blockList = new net.BlockList();

const IPV4_RANGES = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes 255.255.255.255
];

const IPV6_RANGES = [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // local-use NAT64
  ['100::', 64], // discard-only
  ['2001::', 32], // Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4 (embeds an IPv4 address)
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
];

for (const [network, prefix] of IPV4_RANGES) blockList.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of IPV6_RANGES) blockList.addSubnet(network, prefix, 'ipv6');

// IPv4-mapped IPv6 addresses (::ffff:a.b.c.d) can wrap a private IPv4 address. DNS never
// returns them for real websites, so any IPv6 address in this range is refused.
// This list is kept apart and only used for IPv6 input: Node's BlockList treats every plain
// IPv4 address as an IPv4-mapped address internally, so putting this range in the main list
// would block all IPv4 addresses.
const mappedList = new net.BlockList();
mappedList.addSubnet('::ffff:0:0', 96, 'ipv6');

// True when the address must not be fetched. Anything that is not a valid IP is refused.
export function isPrivateIp(address) {
  const clean = String(address).split('%')[0]; // drop an IPv6 zone id such as fe80::1%eth0
  const family = net.isIP(clean);

  if (family === 0) return true;
  if (family === 4) return blockList.check(clean, 'ipv4');
  return blockList.check(clean, 'ipv6') || mappedList.check(clean, 'ipv6');
}
