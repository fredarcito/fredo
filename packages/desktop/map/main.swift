// Apple's map for Fredo: one place, or the way between two. It asks MapKit, which needs no key
// nor to know where the person is. In: {"place"} or {"from","to","by"} on the standard input.
// Out: one JSON object, with a square picture as a JPEG. Exit 2: a place was not found, and 3:
// there is no way between them. -AppleLanguages chooses the language of the directions.

import AppKit
import MapKit

struct Ask: Decodable { var place: String?, from: String?, to: String?, by: String? }
struct Step: Encodable { let text: String, meters: Double }
struct Answer: Encodable { var name = "", address = "", image = Data(), seconds: Double?, meters: Double?, steps: [Step]? }
struct Missing: Error { let code: Int32, what: String }

// MapKit prints things of its own on the standard output: only the answer goes there.
let output = FileHandle(fileDescriptor: dup(1))
dup2(2, 1)

let side: CGFloat = 466
let cyan = NSColor(red: 0.07, green: 0.9, blue: 0.87, alpha: 1), coral = NSColor(red: 1, green: 0.38, blue: 0.39, alpha: 1)

func find(_ words: String) async throws -> MKMapItem {
  let request = MKLocalSearch.Request()
  request.naturalLanguageQuery = words
  guard let item = try? await MKLocalSearch(request: request).start().mapItems.first else { throw Missing(code: 2, what: words) }
  return item
}

/// The map of a rectangle, with the way and the points over it.
@MainActor func draw(_ box: MKMapRect, _ way: MKPolyline?, _ points: [CLLocationCoordinate2D]) async throws -> Data {
  let options = MKMapSnapshotter.Options()
  options.mapRect = box
  options.size = NSSize(width: side, height: side)
  options.appearance = NSAppearance(named: .darkAqua)
  if #available(macOS 14, *) {
    let looks = MKStandardMapConfiguration(emphasisStyle: .default)
    looks.pointOfInterestFilter = .excludingAll
    options.preferredConfiguration = looks
  } else { options.pointOfInterestFilter = .excludingAll }
  let shot = try await MKMapSnapshotter(options: options).start()
  // One pixel for each of the robot's, whatever this Mac's screen has.
  let picture = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(side), pixelsHigh: Int(side), bitsPerSample: 8, samplesPerPixel: 4,
                                 hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: picture)
  shot.image.draw(in: NSRect(origin: .zero, size: options.size))
  if let way {
    let line = NSBezierPath()
    for i in 0..<way.pointCount {
      let at = shot.point(for: way.points()[i].coordinate)
      if i == 0 { line.move(to: at) } else { line.line(to: at) }
    }
    line.lineWidth = 8
    line.lineCapStyle = .round
    line.lineJoinStyle = .round
    cyan.setStroke()
    line.stroke()
  }
  for (i, point) in points.enumerated() {
    let at = shot.point(for: point), last = i == points.count - 1
    for (radius, color) in [(last ? 16.0 : 12, NSColor.white), (last ? 13 : 9, last ? coral : cyan)] {
      color.setFill()
      NSBezierPath(ovalIn: NSRect(x: at.x - radius, y: at.y - radius, width: 2 * radius, height: 2 * radius)).fill()
    }
  }
  return picture.representation(using: .jpeg, properties: [.compressionFactor: 0.7])!
}

/// The rectangle of the whole picture, so that this one ends between the head and the text.
func around(_ box: MKMapRect) -> MKMapRect {
  let scale = max(box.width / 320, box.height / 215, 0.5) // map points for each pixel
  return MKMapRect(x: box.midX - scale * side / 2, y: box.midY - scale * 200, width: scale * side, height: scale * side)
}

@MainActor func answer(_ ask: Ask) async throws -> Answer {
  let to = try await find(ask.to ?? ask.place ?? "")
  let center = to.placemark.coordinate, road = [to.placemark.thoroughfare, to.placemark.subThoroughfare].compactMap { $0 }.joined(separator: " ")
  let address = [road.isEmpty ? nil : road, to.placemark.subLocality ?? to.placemark.locality].compactMap { $0 }.joined(separator: ", ")
  var out = Answer(name: to.name ?? ask.to ?? "", address: address)
  guard let start = ask.from else {
    let half = 500 * MKMapPointsPerMeterAtLatitude(center.latitude), at = MKMapPoint(center)
    out.image = try await draw(around(MKMapRect(x: at.x - half * 0.7, y: at.y - half * 0.47, width: half * 1.4, height: half * 0.94)), nil, [center])
    return out
  }
  let from = try await find(start)
  let request = MKDirections.Request()
  request.source = from
  request.destination = to
  request.transportType = ask.by == "walk" ? .walking : .automobile
  guard let way = try? await MKDirections(request: request).calculate().routes.first else { throw Missing(code: 3, what: "way") }
  out.seconds = way.expectedTravelTime
  out.meters = way.distance
  out.steps = way.steps.filter { !$0.instructions.isEmpty }.map { Step(text: $0.instructions, meters: $0.distance) }
  out.image = try await draw(around(way.polyline.boundingMapRect), way.polyline, [from.placemark.coordinate, center])
  return out
}

Task { @MainActor in
  do {
    let ask = try JSONDecoder().decode(Ask.self, from: FileHandle.standardInput.readDataToEndOfFile())
    output.write(try JSONEncoder().encode(try await answer(ask)))
    exit(0)
  } catch let missing as Missing {
    FileHandle.standardError.write(Data(missing.what.utf8))
    exit(missing.code)
  } catch {
    FileHandle.standardError.write(Data("\(error)".utf8))
    exit(1)
  }
}
NSApplication.shared.setActivationPolicy(.prohibited)
NSApplication.shared.run()
