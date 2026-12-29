import AppKit
let output = URL(fileURLWithPath:CommandLine.arguments[1])
let source = NSImage(contentsOfFile:"Tools/tosen.svg")!
try FileManager.default.createDirectory(at:output,withIntermediateDirectories:true)
for size in [16,32,128,256,512] {
    for factor in [1,2] {
        let n = size * factor
        let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:n,pixelsHigh:n,bitsPerSample:8,
             samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep:bitmap)
        let rect = NSRect(x:0,y:0,width:n,height:n)
        source.draw(in:rect.insetBy(dx:rect.width * 0.044,dy:rect.height * 0.044))
        NSGraphicsContext.restoreGraphicsState()
        let name = "icon_\(size)x\(size)" + (factor == 2 ? "@2x" : "") + ".png"
        try bitmap.representation(using:.png,properties:[:])!.write(to:output.appendingPathComponent(name))
    }
}

// PNG representations in a standard ICNS container, also buildable without a GUI session.
func chunk(_ name:String, _ payload:Data) -> Data {
    var length = UInt32(payload.count+8).bigEndian
    return Data(name.utf8) + withUnsafeBytes(of:&length){ Data($0) } + payload
}
var payload = Data()
for (tag, filename) in [("icp4","16x16"),("icp5","32x32"),("icp6","32x32@2x"),
                        ("ic07","128x128"),("ic08","256x256"),("ic09","512x512"),("ic10","512x512@2x"),
                        ("ic11","16x16@2x"),("ic12","32x32@2x"),("ic13","128x128@2x"),("ic14","256x256@2x")] {
    payload.append(chunk(tag,try Data(contentsOf:output.appendingPathComponent("icon_"+filename+".png"))))
}
let dest = output.deletingPathExtension().appendingPathExtension("icns")
try chunk("icns",payload).write(to:dest)
precondition(NSImage(contentsOf:dest) != nil)
