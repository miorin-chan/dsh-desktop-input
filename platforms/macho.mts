import assert from 'node:assert/strict'

export function verifyDarwinMachO(bytes: Uint8Array, expectedCpus: readonly string[]): void {
  assert.deepEqual(expectedCpus, ['arm64'], 'Unsupported macOS target architecture list')
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  assert.ok(view.length >= 32, 'Truncated Mach-O header')
  assert.equal(view.readUInt32LE(0), 0xfeedfacf, 'Expected single-architecture 64-bit Mach-O executable')
  assert.equal(view.readUInt32LE(4), 0x0100000c, 'Expected arm64 Mach-O CPU_TYPE_ARM64')
  assert.equal(view.readUInt32LE(12), 2, 'Expected MH_EXECUTE Mach-O filetype')
  const ncmds = view.readUInt32LE(16)
  const sizeofcmds = view.readUInt32LE(20)
  assert.ok(ncmds > 0 && 32 + sizeofcmds <= view.length, 'Invalid Mach-O load command table')
  let offset = 32
  let hasCodeSignature = false
  for (let i = 0; i < ncmds; i++) {
    assert.ok(offset + 8 <= 32 + sizeofcmds, 'Truncated Mach-O load command')
    const cmd = view.readUInt32LE(offset)
    const cmdsize = view.readUInt32LE(offset + 4)
    assert.ok(cmdsize >= 8 && offset + cmdsize <= 32 + sizeofcmds, 'Invalid Mach-O load command size')
    if (cmd === 0x1d) {
      assert.equal(cmdsize, 16, 'Invalid LC_CODE_SIGNATURE command size')
      const dataoff = view.readUInt32LE(offset + 8)
      const datasize = view.readUInt32LE(offset + 12)
      assert.ok(
        dataoff >= 32 + sizeofcmds && datasize > 0 && dataoff + datasize <= view.length,
        'Invalid Mach-O code signature range',
      )
      hasCodeSignature = true
    }
    offset += cmdsize
  }
  assert.equal(offset, 32 + sizeofcmds, 'Mach-O load command table size mismatch')
  assert.ok(hasCodeSignature, 'Missing Mach-O LC_CODE_SIGNATURE in packaged Mac helper')
}
