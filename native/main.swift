import AppKit
import AVFoundation
import UserNotifications
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, NSWindowDelegate, AVSpeechSynthesizerDelegate, UNUserNotificationCenterDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private let server = Process()
    private let input = Pipe()
    private let output = Pipe()
    private var buffer = Data()
    private var serverPort: Int?
    private let recording = FileManager.default.temporaryDirectory.appendingPathComponent("fulano-\(UUID().uuidString).wav")
    private let synthesizer = AVSpeechSynthesizer()
    private var recorder: AVAudioRecorder?
    private var meter: Timer?
    private var pendingSpeech = 0
    private var spokenTicks = 0
    private var listenRequest = 0
    private var activity: NSObjectProtocol?
    private let token = (0..<4).map { _ in String(UInt64.random(in: .min ... .max), radix: 16) }.joined()

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.addUserScript(WKUserScript(source: "window.FULANO_TOKEN = '\(token)'", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuration.userContentController.add(self, name: "native")
        configuration.preferences.inactiveSchedulingPolicy = .none
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1080, height: 760), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Fulano"
        window.titlebarAppearsTransparent = true
        window.backgroundColor = NSColor(name: nil) { $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(red: 0.106, green: 0.102, blue: 0.094, alpha: 1) : .white }
        webView.underPageBackgroundColor = window.backgroundColor
        webView.setValue(false, forKey: "drawsBackground")
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 680, height: 480)
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        synthesizer.delegate = self
        UNUserNotificationCenter.current().delegate = self
        startServer()
    }

    private func startServer() {
        let candidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node"]
        guard let node = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }), let resources = Bundle.main.resourcePath else {
            return fail("O Node.js não foi encontrado. Instale com brew install node.")
        }
        var environment = ProcessInfo.processInfo.environment
        environment["FULANO_TOKEN"] = token
        environment["FULANO_RECORDING"] = recording.path
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        server.executableURL = URL(fileURLWithPath: node)
        server.arguments = [resources + "/server.mjs"]
        server.environment = environment
        server.standardInput = input
        server.standardOutput = output
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            DispatchQueue.main.async { self?.receive(data) }
        }
        do { try server.run() } catch { fail(error.localizedDescription) }
    }

    private func receive(_ data: Data) {
        guard serverPort == nil else { return }
        if data.isEmpty { return fail("O servidor local não iniciou.") }
        buffer.append(data)
        guard let end = buffer.firstIndex(of: 10),
              let message = try? JSONSerialization.jsonObject(with: buffer[..<end]) as? [String: Int],
              let port = message["port"] else { return }
        serverPort = port
        webView.load(URLRequest(url: URL(string: "http://127.0.0.1:\(port)/")!))
    }

    private func fail(_ message: String) {
        output.fileHandleForReading.readabilityHandler = nil
        let alert = NSAlert()
        alert.messageText = "Não foi possível abrir"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        switch action {
        case "chooseFolder": choose(folder: body["path"] as? String)
        case "chooseFiles": choose(folder: nil)
        case "listen": listen(automatic: body["automatic"] as? Bool ?? false)
        case "stopListening": stopListening(send: true)
        case "cancelListening": stopListening(send: false)
        case "speak": speak(body["text"] as? String ?? "", rate: body["rate"] as? Double ?? 1)
        case "silence": silence()
        case "microphoneSettings":
            NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")!)
        case "busy": setBusy(body["on"] as? Bool ?? false)
        case "notify": notify(title: body["title"] as? String ?? "Fulano", text: body["text"] as? String ?? "", chat: body["chat"] as? String ?? "")
        default: break
        }
    }

    private func call(_ script: String, _ arguments: [String: Any]) {
        webView.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page)
    }

    private func voice(_ type: String, _ value: Double = 0) {
        call("window.voiceEvent(type, value)", ["type": type, "value": value])
    }

    private func choose(folder: String?) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = folder != nil
        panel.canChooseFiles = folder == nil
        panel.allowsMultipleSelection = folder == nil
        panel.canCreateDirectories = folder != nil
        panel.prompt = folder == nil ? "Anexar" : "Escolher"
        if let folder { panel.directoryURL = URL(fileURLWithPath: folder) }
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK else { return }
            let paths = panel.urls.map(\.path)
            if folder == nil { self?.call("window.addFiles(paths)", ["paths": paths]) }
            else if let path = paths.first { self?.call("window.setFolder(path)", ["path": path]) }
        }
    }

    private func listen(automatic: Bool) {
        stopListening(send: false)
        listenRequest += 1
        let request = listenRequest
        AVCaptureDevice.requestAccess(for: .audio) { granted in
            DispatchQueue.main.async {
                guard request == self.listenRequest else { return }
                if granted { self.record(automatic: automatic) } else { self.voice("denied") }
            }
        }
    }

    private func record(automatic: Bool) {
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
        ]
        guard let recorder = try? AVAudioRecorder(url: recording, settings: settings) else { return voice("failed") }
        recorder.isMeteringEnabled = true
        guard recorder.record() else { return voice("failed") }
        self.recorder = recorder
        voice("listening")
        var floor: Float = -50
        var ticks = 0
        spokenTicks = 0
        var quiet = 0
        meter = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            guard let self, let recorder = self.recorder else { return }
            recorder.updateMeters()
            let power = recorder.averagePower(forChannel: 0)
            ticks += 1
            if ticks > 2 { floor = power < floor ? power : min(floor + 0.15, -30) }
            let talking = ticks > 2 && power > max(floor + 10, -45)
            if talking { self.spokenTicks += 1; quiet = 0 } else { quiet += 1 }
            self.voice("level", Double(max(0, min(1, (power + 55) / 45))))
            if ticks > 3000 { return self.stopListening(send: true) }
            guard automatic else { return }
            if self.spokenTicks >= 3, quiet >= 13 { self.stopListening(send: true) }
            else if self.spokenTicks < 3, ticks > 300 { self.stopListening(send: true) }
        }
    }

    private func stopListening(send: Bool) {
        listenRequest += 1
        meter?.invalidate()
        meter = nil
        guard let recorder else { return }
        recorder.stop()
        self.recorder = nil
        let heard = spokenTicks >= 3
        if send { voice(heard ? "recorded" : "silent") }
        if !send || !heard { try? FileManager.default.removeItem(at: recording) }
    }

    private lazy var speechVoice: AVSpeechSynthesisVoice? = {
        let voices = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == "pt-BR" }
        return voices.max { score($0) < score($1) } ?? AVSpeechSynthesisVoice(language: "pt-BR")
    }()

    private func score(_ voice: AVSpeechSynthesisVoice) -> Int {
        voice.quality.rawValue * 10 + (voice.name.hasPrefix("Luciana") ? 1 : 0)
    }

    private func speak(_ text: String, rate: Double) {
        guard !text.isEmpty else { return }
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = speechVoice
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate * Float(max(0.6, min(1.5, rate)))
        pendingSpeech += 1
        synthesizer.speak(utterance)
    }

    private func silence() {
        pendingSpeech = 0
        synthesizer.stopSpeaking(at: .immediate)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard self.pendingSpeech > 0 else { return }
            self.pendingSpeech -= 1
            if self.pendingSpeech == 0 { self.voice("spoken") }
        }
    }

    private func setBusy(_ busy: Bool) {
        if busy, activity == nil {
            activity = ProcessInfo.processInfo.beginActivity(options: .userInitiated, reason: "Fulano")
        } else if !busy, let current = activity {
            ProcessInfo.processInfo.endActivity(current)
            activity = nil
        }
    }

    private func notify(title: String, text: String, chat: String) {
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { return }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = text
            content.sound = .default
            content.userInfo = ["chat": chat]
            center.add(UNNotificationRequest(identifier: chat, content: content, trigger: nil))
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let chat = response.notification.request.content.userInfo["chat"] as? String ?? ""
        DispatchQueue.main.async {
            self.showWindow()
            self.call("window.showChat(id)", ["id": chat])
        }
        completionHandler()
    }

    private func showWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard activity != nil else { return true }
        call("window.endVoice()", [:])
        window.orderOut(nil)
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { showWindow() }
        return true
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.host == "127.0.0.1", url.port == serverPort { return decisionHandler(.allow) }
        if action.navigationType == .linkActivated, ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        silence()
        stopListening(send: false)
        try? input.fileHandleForWriting.close()
    }

    private func buildMenu() {
        let menu = NSMenu()
        func add(_ title: String, _ items: [(String, Selector, String)]) {
            let submenu = NSMenu(title: title)
            for (name, action, key) in items { submenu.addItem(withTitle: name, action: action, keyEquivalent: key) }
            let item = NSMenuItem()
            item.submenu = submenu
            menu.addItem(item)
        }
        add("Fulano", [
            ("Ocultar", #selector(NSApplication.hide(_:)), "h"),
            ("Encerrar", #selector(NSApplication.terminate(_:)), "q"),
        ])
        add("Editar", [
            ("Desfazer", Selector(("undo:")), "z"),
            ("Refazer", Selector(("redo:")), "Z"),
            ("Recortar", #selector(NSText.cut(_:)), "x"),
            ("Copiar", #selector(NSText.copy(_:)), "c"),
            ("Colar", #selector(NSText.paste(_:)), "v"),
            ("Selecionar tudo", #selector(NSText.selectAll(_:)), "a"),
        ])
        add("Janela", [
            ("Minimizar", #selector(NSWindow.performMiniaturize(_:)), "m"),
            ("Fechar", #selector(NSWindow.performClose(_:)), "w"),
        ])
        NSApp.mainMenu = menu
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
