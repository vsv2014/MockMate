// Synthetic audio fixtures shared by route tests. These are deliberately small,
// deterministic WAV buffers; they do not require a media tool or provider key.
export function wav(seconds, byteRate = 16000) {
  const dataSize = Math.round(seconds * byteRate)
  const out = Buffer.alloc(44 + dataSize)
  out.write('RIFF', 0, 'ascii')
  out.writeUInt32LE(out.length - 8, 4)
  out.write('WAVE', 8, 'ascii')
  out.write('fmt ', 12, 'ascii')
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(16000, 24)
  out.writeUInt32LE(byteRate, 28)
  out.writeUInt16LE(1, 32)
  out.writeUInt16LE(8, 34)
  out.write('data', 36, 'ascii')
  out.writeUInt32LE(dataSize, 40)
  return out
}
