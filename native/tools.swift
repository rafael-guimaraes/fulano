import AppKit
import PDFKit
import Vision

let arguments = CommandLine.arguments
guard arguments.count == 3, arguments[1] == "pdf", let document = PDFDocument(url: URL(fileURLWithPath: arguments[2])) else {
    FileHandle.standardError.write(Data("could not open the PDF\n".utf8))
    exit(1)
}

func recognize(_ page: PDFPage) -> String {
    let bounds = page.bounds(for: .mediaBox)
    let scale = 2000 / max(bounds.width, bounds.height)
    let image = page.thumbnail(of: NSSize(width: bounds.width * scale, height: bounds.height * scale), for: .mediaBox)
    guard let bitmap = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return "" }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["pt-BR", "en-US"]
    try? VNImageRequestHandler(cgImage: bitmap).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
}

var scanned = 0
for index in 0..<document.pageCount {
    guard let page = document.page(at: index) else { continue }
    var text = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty, scanned < 15 {
        scanned += 1
        text = recognize(page)
    }
    if !text.isEmpty { print("[page \(index + 1)]\n\(text)\n") }
}
