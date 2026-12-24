// What a person says, as text. All of it happens on this Mac, with Apple's own model: it
// writes no files, needs no internet and never opens a microphone.
//   fredo-listen          takes Opus packets while they talk (mono, 60 ms, each after its length
//                         in two bytes, little-endian); prints the text once they end
//   fredo-listen install  gets the model of this Mac's language, if it is not here yet
// Exit codes: 3, this macOS is too old (it takes 26); 4, the language's model is not here.
import AVFoundation
import Foundation
import Speech

@available(macOS 26, *)
func language() async -> Locale {
    let installed = await SpeechTranscriber.installedLocales
    for wanted in Locale.preferredLanguages.map(Locale.init(identifier:)) {
        guard let best = await SpeechTranscriber.supportedLocale(equivalentTo: wanted) else { continue }
        // Another country's is better than waiting for a download.
        let near = installed.filter { $0.language.languageCode == wanted.language.languageCode }
        return near.isEmpty || near.contains { $0.identifier == best.identifier } ? best : near[0]
    }
    return Locale(identifier: "en_US")
}

@available(macOS 26, *)
func install() async throws {
    let locale = await language()
    try await AssetInventory.reserve(locale: locale)
    try await AssetInventory.assetInstallationRequest(supporting: [SpeechTranscriber(locale: locale, preset: .transcription)])?
        .downloadAndInstall()
}

@available(macOS 26, *)
func listen() async throws -> String {
    let locale = await language()
    let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
    try await AssetInventory.reserve(locale: locale)
    guard await AssetInventory.status(forModules: [transcriber]) == .installed else { exit(4) }
    var opus = AudioStreamBasicDescription(mSampleRate: 48000, mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
        mFramesPerPacket: 2880, mBytesPerFrame: 0, mChannelsPerFrame: 1, mBitsPerChannel: 0, mReserved: 0)
    guard let given = AVAudioFormat(streamDescription: &opus),
          let wanted = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]),
          let converter = AVAudioConverter(from: given, to: wanted) else { throw CocoaError(.featureUnsupported) }

    let (samples, feed) = AsyncStream.makeStream(of: AnalyzerInput.self)
    Thread.detachNewThread {
        while let packet = packet() {
            let from = AVAudioCompressedBuffer(format: given, packetCapacity: 1, maximumPacketSize: packet.count)
            packet.copyBytes(to: from.data.assumingMemoryBound(to: UInt8.self), count: packet.count)
            from.byteLength = UInt32(packet.count)
            from.packetCount = 1
            from.packetDescriptions![0] = AudioStreamPacketDescription(mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: UInt32(packet.count))
            guard let to = AVAudioPCMBuffer(pcmFormat: wanted, frameCapacity: AVAudioFrameCount(wanted.sampleRate / 8)) else { continue }
            var taken = false
            converter.convert(to: to, error: nil) { _, status in
                status.pointee = taken ? .noDataNow : .haveData
                defer { taken = true }
                return taken ? nil : from
            }
            if to.frameLength > 0 { feed.yield(AnalyzerInput(buffer: to)) }
        }
        feed.finish()
    }
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    let text = Task {
        var all = ""
        for try await part in transcriber.results { all += String(part.text.characters) }
        return all
    }
    // Without a word in all of it, the results would never end.
    guard let end = try await analyzer.analyzeSequence(samples) else { return "" }
    try await analyzer.finalizeAndFinish(through: end)
    return try await text.value.trimmingCharacters(in: .whitespacesAndNewlines)
}

/// The next one, or nil once they ended.
func packet() -> Data? {
    guard let size = try? FileHandle.standardInput.read(upToCount: 2), size.count == 2 else { return nil }
    let bytes = Int(size[0]) | Int(size[1]) << 8
    guard bytes > 0, let packet = try? FileHandle.standardInput.read(upToCount: bytes), packet.count == bytes else { return nil }
    return packet
}

if #available(macOS 26, *) {
    do {
        if CommandLine.arguments.dropFirst().first == "install" {
            try await install()
        } else {
            print(try await listen())
        }
    } catch {
        FileHandle.standardError.write(Data("fredo-listen: \(error)\n".utf8))
        exit(1)
    }
} else {
    exit(3)
}
