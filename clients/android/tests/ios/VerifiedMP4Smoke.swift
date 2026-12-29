// SPDX-License-Identifier: GPL-3.0-or-later
import AVFoundation
import Foundation

@main
struct VerifiedMP4Smoke {
  static func main() async throws {
    let args = CommandLine.arguments
    guard args.count == 3, let length = UInt64(args[2]) else {
      throw VerifiedMP4Error.invalidCapability
    }
    let loader = try VerifiedMP4Loader(address: args[1], length: length)
    precondition(VerifiedMP4Loader.parseAddress("https://example.invalid/a.mp4") == nil)
    precondition(VerifiedMP4Loader.parseAddress(args[1] + "?query=1") == nil)

    let range = try VerifiedMP4Range(first: 0, last: 15, total: Int64(length))
    let wrong = HTTPURLResponse(url: loader.address, statusCode: 206, httpVersion: "HTTP/1.1",
      headerFields: ["Content-Range": "bytes 1-16/\(length)", "Content-Length": "16"])!
    precondition(!range.accepts(wrong, address: loader.address))
    let client = VerifiedMP4RangeClient(address: loader.address)
    client.close()
    let closed: Bool = await withCheckedContinuation { continuation in
      _ = client.fetch(range) { result in
        switch result {
        case .success: continuation.resume(returning: false)
        case .failure: continuation.resume(returning: true)
        }
      }
    }
    precondition(closed)
    defer { loader.close() }
    let asset = loader.makeAsset()
    let duration = try await asset.load(.duration)
    precondition(duration.seconds > 6 && duration.seconds < 30)
    let tracks = try await asset.loadTracks(withMediaType: .video)
    precondition(!tracks.isEmpty)
    let generator = AVAssetImageGenerator(asset: asset)
    generator.requestedTimeToleranceBefore = .zero
    generator.requestedTimeToleranceAfter = .zero
    for second in [0.0, 6.0] {
      let frame = try await generator.image(at: CMTime(seconds: second, preferredTimescale: 600))
      precondition(frame.image.width > 0 && frame.image.height > 0)
      precondition(abs(frame.actualTime.seconds - second) < 0.2)
    }
    print("AVFoundation decoded the owned MP4 at start and seek through the range loader.")
  }
}
