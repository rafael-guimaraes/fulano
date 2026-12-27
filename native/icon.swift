import AppKit

let ink = NSColor(red: 0.09, green: 0.086, blue: 0.078, alpha: 1)
let blush = NSColor(red: 0.929, green: 0.765, blue: 0.722, alpha: 1)

func face() -> NSBezierPath {
    func point(_ x: CGFloat, _ y: CGFloat) -> NSPoint { NSPoint(x: x, y: y) }
    let path = NSBezierPath()
    path.move(to: point(27, 43))
    path.curve(to: point(50, 15), controlPoint1: point(27, 22), controlPoint2: point(35, 15))
    path.curve(to: point(73, 43), controlPoint1: point(65, 15), controlPoint2: point(73, 22))
    path.close()
    path.append(NSBezierPath(roundedRect: NSRect(x: 8, y: 42, width: 84, height: 9), xRadius: 4.5, yRadius: 4.5))
    path.append(NSBezierPath(ovalIn: NSRect(x: 32, y: 59, width: 10, height: 10)))
    path.append(NSBezierPath(ovalIn: NSRect(x: 58, y: 59, width: 10, height: 10)))
    path.move(to: point(50, 78))
    path.curve(to: point(30, 80), controlPoint1: point(45, 72), controlPoint2: point(37, 74))
    path.curve(to: point(50, 81), controlPoint1: point(37, 87), controlPoint2: point(46, 86))
    path.curve(to: point(70, 80), controlPoint1: point(54, 86), controlPoint2: point(63, 87))
    path.curve(to: point(50, 78), controlPoint1: point(63, 74), controlPoint2: point(55, 72))
    path.close()
    return path
}

let folder = CommandLine.arguments[1]
for base in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let size = base * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        let unit = CGFloat(size) / 100
        blush.setFill()
        NSBezierPath(roundedRect: NSRect(x: 10 * unit, y: 10 * unit, width: 80 * unit, height: 80 * unit), xRadius: 18 * unit, yRadius: 18 * unit).fill()
        let shape = face()
        shape.windingRule = .nonZero
        shape.transform(using: AffineTransform(m11: 0.62 * unit, m12: 0, m21: 0, m22: -0.62 * unit, tX: 19 * unit, tY: 81 * unit))
        ink.setFill()
        shape.fill()
        let suffix = scale == 2 ? "@2x" : ""
        try! bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(folder)/icon_\(base)x\(base)\(suffix).png"))
    }
}
