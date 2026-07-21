import AVFoundation
import CoreVideo
import Foundation

guard CommandLine.arguments.count == 2 else {
  fputs("Usage: swift generate-test-video.swift <output.mp4>\n", stderr)
  exit(64)
}

let outputURL = URL(fileURLWithPath: CommandLine.arguments[1])
let width = 640
let height = 360
let framesPerSecond = 30
let durationSeconds = 15
let frameCount = framesPerSecond * durationSeconds

try? FileManager.default.removeItem(at: outputURL)
try FileManager.default.createDirectory(
  at: outputURL.deletingLastPathComponent(),
  withIntermediateDirectories: true
)

let writer = try AVAssetWriter(outputURL: outputURL, fileType: .mp4)
let compression: [String: Any] = [
  AVVideoAverageBitRateKey: 1_500_000,
  AVVideoExpectedSourceFrameRateKey: framesPerSecond,
  AVVideoMaxKeyFrameIntervalKey: framesPerSecond,
]
let settings: [String: Any] = [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: width,
  AVVideoHeightKey: height,
  AVVideoCompressionPropertiesKey: compression,
]
let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
input.expectsMediaDataInRealTime = false

let attributes: [String: Any] = [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
  kCVPixelBufferWidthKey as String: width,
  kCVPixelBufferHeightKey as String: height,
]
let adaptor = AVAssetWriterInputPixelBufferAdaptor(
  assetWriterInput: input,
  sourcePixelBufferAttributes: attributes
)

guard writer.canAdd(input) else {
  fputs("AVAssetWriter cannot add the H.264 video input.\n", stderr)
  exit(65)
}

writer.add(input)
guard writer.startWriting() else {
  throw writer.error ?? NSError(domain: "FrameBoostTestVideo", code: 1)
}
writer.startSession(atSourceTime: .zero)

func makeFrame(index: Int) throws -> CVPixelBuffer {
  guard let pool = adaptor.pixelBufferPool else {
    throw NSError(domain: "FrameBoostTestVideo", code: 2)
  }
  var optionalBuffer: CVPixelBuffer?
  let status = CVPixelBufferPoolCreatePixelBuffer(nil, pool, &optionalBuffer)
  guard status == kCVReturnSuccess, let buffer = optionalBuffer else {
    throw NSError(domain: "FrameBoostTestVideo", code: Int(status))
  }

  CVPixelBufferLockBaseAddress(buffer, [])
  defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
  guard let baseAddress = CVPixelBufferGetBaseAddress(buffer) else {
    throw NSError(domain: "FrameBoostTestVideo", code: 3)
  }

  let bytesPerRow = CVPixelBufferGetBytesPerRow(buffer)
  let pixels = baseAddress.assumingMemoryBound(to: UInt8.self)
  let time = Double(index) / Double(framesPerSecond)
  let movingCenter = Int((sin(time * 1.7) * 0.4 + 0.5) * Double(width))

  for y in 0..<height {
    for x in 0..<width {
      let offset = y * bytesPerRow + x * 4
      let checker = ((x / 24) + (y / 24)) % 2 == 0 ? 18 : 0
      let distance = abs(x - movingCenter)
      let highlight = max(0, 110 - distance)
      let noise = (x * 17 + y * 31 + index * 13) % 19
      let red = min(255, 35 + x * 165 / width + highlight + checker + noise)
      let green = min(255, 45 + y * 150 / height + checker + noise / 2)
      let blue = min(255, 70 + (width - x) * 120 / width + highlight / 2)
      pixels[offset] = UInt8(blue)
      pixels[offset + 1] = UInt8(green)
      pixels[offset + 2] = UInt8(red)
      pixels[offset + 3] = 255
    }
  }
  return buffer
}

for frameIndex in 0..<frameCount {
  while !input.isReadyForMoreMediaData {
    Thread.sleep(forTimeInterval: 0.002)
  }
  let presentationTime = CMTime(value: CMTimeValue(frameIndex), timescale: CMTimeScale(framesPerSecond))
  let pixelBuffer = try makeFrame(index: frameIndex)
  guard adaptor.append(pixelBuffer, withPresentationTime: presentationTime) else {
    throw writer.error ?? NSError(domain: "FrameBoostTestVideo", code: 4)
  }
}

input.markAsFinished()
let finished = DispatchSemaphore(value: 0)
writer.finishWriting { finished.signal() }
finished.wait()

guard writer.status == .completed else {
  throw writer.error ?? NSError(domain: "FrameBoostTestVideo", code: 5)
}

let attributesResult = try FileManager.default.attributesOfItem(atPath: outputURL.path)
let size = attributesResult[.size] as? NSNumber ?? 0
print("Generated \(durationSeconds)s MP4 at \(width)x\(height), \(size) bytes: \(outputURL.path)")
