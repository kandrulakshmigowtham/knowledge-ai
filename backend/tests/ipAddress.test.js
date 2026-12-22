import { describe, it, expect } from 'vitest';
import { isPrivateIp } from '../src/utils/ipAddress.js';

describe('isPrivateIp', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '10.255.255.255',
    '100.64.0.1',
    '127.0.0.1',
    '127.1.2.3',
    '169.254.169.254', // cloud metadata
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1', // IPv4-mapped loopback
    '::ffff:7f00:1', // same address, hex form
    '::ffff:169.254.169.254',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '2002:7f00:1::1', // 6to4 wrapping 127.0.0.1
    '64:ff9b::7f00:1', // NAT64 wrapping 127.0.0.1
  ])('treats %s as not allowed', (address) => {
    expect(isPrivateIp(address)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '93.184.216.34',
    '1.1.1.1',
    '172.15.255.255', // just below 172.16.0.0/12
    '172.32.0.1', // just above it
    '100.63.255.255',
    '2606:4700:4700::1111',
    '2a00:1450:4001:81b::200e',
  ])('treats %s as public', (address) => {
    expect(isPrivateIp(address)).toBe(false);
  });

  it('refuses values that are not IP addresses', () => {
    expect(isPrivateIp('example.com')).toBe(true);
    expect(isPrivateIp('')).toBe(true);
    expect(isPrivateIp('999.1.1.1')).toBe(true);
  });
});
