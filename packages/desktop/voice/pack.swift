// Makes Fredo's voice small enough for a robot on a weak network: takes 16-bit mono sound at
// 44100 Hz and gives Opus packets (mono, 60 ms, each after its length in two bytes,
// little-endian), the same that a robot sends when someone talks to it.
import AVFoundation

var opus = AudioStreamBasicDescription(mSampleRate: 24000, mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
    mFramesPerPacket: 1440, mBytesPerFrame: 0, mChannelsPerFrame: 1, mBitsPerChannel: 0, mReserved: 0)
guard let given = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 44100, channels: 1, interleaved: true),
      let wanted = AVAudioFormat(streamDescription: &opus),
      let converter = AVAudioConverter(from: given, to: wanted) else { exit(1) }
converter.bitRate = 32000

let output = FileHandle.standardOutput
var ended = false
while true {
    let to = AVAudioCompressedBuffer(format: wanted, packetCapacity: 1, maximumPacketSize: max(converter.maximumOutputPacketSize, 1500))
    var failure: NSError?
    let status = converter.convert(to: to, error: &failure) { _, state in
        var data = Data()
        // A pipe gives what it has: never half a sample.
        while !ended, data.isEmpty || data.count % 2 == 1 {
            let more = (try? FileHandle.standardInput.read(upToCount: data.isEmpty ? 8820 : 1)) ?? nil
            if let more, !more.isEmpty { data.append(more) } else { ended = true }
        }
        let frames = AVAudioFrameCount(data.count / 2)
        guard frames > 0, let from = AVAudioPCMBuffer(pcmFormat: given, frameCapacity: frames) else {
            state.pointee = .endOfStream
            return nil
        }
        from.frameLength = frames
        data.withUnsafeBytes { _ = memcpy(from.int16ChannelData![0], $0.baseAddress!, Int(frames) * 2) }
        state.pointee = .haveData
        return from
    }
    if to.packetCount > 0 {
        let size = Int(to.packetDescriptions?[0].mDataByteSize ?? to.byteLength)
        output.write(Data([UInt8(size & 255), UInt8(size >> 8)]) + Data(bytes: to.data, count: size))
    }
    if status == .error { exit(1) }
    if status == .endOfStream { break }
}
