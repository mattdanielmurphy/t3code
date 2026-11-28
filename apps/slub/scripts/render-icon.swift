import AppKit

let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
NSColor(srgbRed: 0.09, green: 0.24, blue: 0.22, alpha: 1).setFill()
NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: 1024, height: 1024), xRadius: 224, yRadius: 224).fill()
let stroke = NSBezierPath()
stroke.move(to: NSPoint(x: 712, y: 734))
stroke.line(to: NSPoint(x: 418, y: 734))
stroke.curve(to: NSPoint(x: 418, y: 512), controlPoint1: NSPoint(x: 274, y: 734), controlPoint2: NSPoint(x: 274, y: 512))
stroke.line(to: NSPoint(x: 606, y: 512))
stroke.curve(to: NSPoint(x: 606, y: 290), controlPoint1: NSPoint(x: 750, y: 512), controlPoint2: NSPoint(x: 750, y: 290))
stroke.line(to: NSPoint(x: 312, y: 290))
stroke.lineWidth = 80
stroke.lineCapStyle = .round
NSColor(srgbRed: 0.914, green: 0.863, blue: 0.6, alpha: 1).setStroke()
stroke.stroke()
NSColor(srgbRed: 0.914, green: 0.863, blue: 0.6, alpha: 1).setFill()
NSBezierPath(ovalIn: NSRect(x: 692, y: 250, width: 80, height: 80)).fill()
NSGraphicsContext.restoreGraphicsState()
try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
