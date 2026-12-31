import AppKit
import Foundation

final class AppDelegate: NSObject, NSApplicationDelegate {
    private let bridge = BridgeServer()
    private var statusItem: NSStatusItem?
    private var eventTap: CFMachPort?
    private var hotkeyRetry: Timer?
    private var pendingChromeSlot: SlotFrame?
    private var pendingChromeWindow: FrontWindow?
    private var pendingGroupMove = false
    private var pendingGroupOccupant = false
    private var pendingChromeToken = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        SlotStore.ensureSupportDir()
        _ = WindowControl.isTrusted(prompt: true)
        setupMenu()
        ensureHotkeys()
        hotkeyRetry = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            self?.ensureHotkeys()
        }
        bridge.onMessage = { [weak self] message, client in
            self?.handle(message, from: client)
        }
        bridge.start()
    }

    private func setupMenu() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let image = Self.menuBarIcon() {
            item.button?.image = image
            item.button?.imagePosition = .imageOnly
            item.button?.toolTip = "Palette"
        } else {
            item.button?.title = "Palette"
        }
        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "Open Settings", action: #selector(openSettings), keyEquivalent: ","))
        menu.addItem(NSMenuItem(title: "Reload slots", action: #selector(reloadSlots), keyEquivalent: "r"))
        menu.addItem(NSMenuItem(title: "Open Accessibility Settings", action: #selector(openAccessibility), keyEquivalent: ""))
        let hotkeyItem = NSMenuItem(title: "Hotkeys starting…", action: nil, keyEquivalent: "")
        hotkeyItem.tag = 98
        menu.addItem(hotkeyItem)
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Quit Palette Mac", action: #selector(quit), keyEquivalent: "q"))
        item.menu = menu
        statusItem = item
        reloadSlots()
    }

    @objc private func reloadSlots() {
        guard let menu = statusItem?.menu else { return }
        menu.items.filter { $0.tag == 99 }.forEach { menu.removeItem($0) }
        for slot in SlotStore.currentSlots() {
            let item = NSMenuItem(
                title: "Cmd+\(slot.slot.number) / Ctrl+\(slot.slot.number)  \(slot.slot.label)",
                action: nil,
                keyEquivalent: ""
            )
            item.tag = 99
            menu.insertItem(item, at: menu.items.count - 3)
        }
    }

    @objc private func openSettings() {
        let page = "chrome-extension://gpkenbflgjchcangmageddgoegcioill/src/options/index.html"
        guard let url = URL(string: page) else { return }
        let browsers = [
            "com.brave.Browser",
            "com.brave.Browser.beta",
            "com.brave.Browser.nightly",
            "com.brave.Browser.dev",
            "com.google.Chrome",
            "com.google.Chrome.beta",
            "com.google.Chrome.canary",
            "org.chromium.Chromium",
        ]
        let workspace = NSWorkspace.shared
        for bundleId in browsers {
            guard let appURL = workspace.urlForApplication(withBundleIdentifier: bundleId) else { continue }
            let config = NSWorkspace.OpenConfiguration()
            config.activates = true
            workspace.open([url], withApplicationAt: appURL, configuration: config)
            return
        }
        workspace.open(url)
    }

    @objc private func openAccessibility() {
        let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!
        NSWorkspace.shared.open(url)
    }

    @objc private func quit() {
        NSApp.terminate(nil)
    }

    private func ensureHotkeys() {
        if let eventTap, CFMachPortIsValid(eventTap) {
            if !CGEvent.tapIsEnabled(tap: eventTap) {
                CGEvent.tapEnable(tap: eventTap, enable: true)
            }
            updateHotkeyMenu()
            return
        }
        eventTap = nil
        setupHotkeys()
        updateHotkeyMenu()
    }

    private func updateHotkeyMenu() {
        guard let item = statusItem?.menu?.items.first(where: { $0.tag == 98 }) else { return }
        let live = eventTap.map { CFMachPortIsValid($0) && CGEvent.tapIsEnabled(tap: $0) } ?? false
        item.title = live ? "Hotkeys ready" : "Hotkeys waiting for Accessibility"
    }

    private func setupHotkeys() {
        let mask = CGEventMask(
            (1 << CGEventType.keyDown.rawValue)
                | (1 << CGEventType.tapDisabledByTimeout.rawValue)
                | (1 << CGEventType.tapDisabledByUserInput.rawValue)
        )
        let callback: CGEventTapCallBack = { _, type, event, refcon in
            guard let refcon else { return Unmanaged.passUnretained(event) }
            let delegate = Unmanaged<AppDelegate>.fromOpaque(refcon).takeUnretainedValue()
            if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                if let tap = delegate.eventTap {
                    CGEvent.tapEnable(tap: tap, enable: true)
                }
                return Unmanaged.passUnretained(event)
            }
            guard type == .keyDown else { return Unmanaged.passUnretained(event) }
            return delegate.handleKey(event)
        }
        let refcon = Unmanaged.passUnretained(self).toOpaque()
        eventTap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: mask,
            callback: callback,
            userInfo: refcon
        )
        guard let eventTap else { return }
        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, eventTap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: eventTap, enable: true)
    }

    private func handleKey(_ event: CGEvent) -> Unmanaged<CGEvent>? {
        let flags = event.flags
        let command = flags.contains(.maskCommand)
        let control = flags.contains(.maskControl)
        let other = flags.contains(.maskShift) || flags.contains(.maskAlternate)
        let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
        guard let number = Self.number(for: keyCode), SlotStore.slot(number: number) != nil else {
            return Unmanaged.passUnretained(event)
        }
        if command, !control, !other {
            DispatchQueue.main.async { [weak self] in
                self?.placeFrontWindow(in: number)
            }
            return nil
        }
        if control, !command, !other, Self.frontmostIsMergeableBrowser() {
            DispatchQueue.main.async { [weak self] in
                self?.moveFrontGroup(in: number)
            }
            return nil
        }
        return Unmanaged.passUnretained(event)
    }

    private static func frontmostIsMergeableBrowser() -> Bool {
        WindowControl.isMergeableBrowser(NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "")
    }

    private static func menuBarIcon() -> NSImage? {
        guard let url = Bundle.main.url(forResource: "MenuBarIcon", withExtension: "png"),
              let image = NSImage(contentsOf: url) else {
            return nil
        }
        image.size = NSSize(width: 18, height: 18)
        image.isTemplate = false
        return image
    }

    private static func number(for keyCode: Int64) -> Int? {
        switch keyCode {
        case 18: return 1
        case 19: return 2
        case 20: return 3
        case 21: return 4
        case 23: return 5
        case 22: return 6
        case 26: return 7
        case 28: return 8
        case 25: return 9
        default: return nil
        }
    }

    private func placeFrontWindow(in number: Int) {
        guard WindowControl.isTrusted(prompt: true) else { return }
        guard let slot = SlotStore.slot(number: number), let window = WindowControl.frontWindow() else { return }

        if WindowControl.isMergeableBrowser(window.bundleId) {
            if let occupant = WindowControl.occupant(
                of: slot,
                bundleId: window.bundleId,
                excluding: window.windowID
            ) {
                pendingChromeSlot = slot
                pendingChromeWindow = window
                pendingGroupMove = false
                pendingGroupOccupant = false
                armPendingChromeTimeout()
                bridge.broadcast([
                    "type": "mergeChrome",
                    "bundleId": window.bundleId,
                    "source": NativeJSON.boundsDict(window.bounds),
                    "target": NativeJSON.boundsDict(occupant.bounds),
                ])
                return
            }
        }

        WindowControl.place(window, in: slot)
        reloadSlots()
    }

    private func moveFrontGroup(in number: Int) {
        guard WindowControl.isTrusted(prompt: true) else { return }
        guard let slot = SlotStore.slot(number: number), let window = WindowControl.frontWindow() else { return }
        guard WindowControl.isMergeableBrowser(window.bundleId) else { return }
        if WindowControl.occupies(window, slot: slot) { return }

        let occupant = WindowControl.occupant(
            of: slot,
            bundleId: window.bundleId,
            excluding: window.windowID
        )
        pendingChromeSlot = slot
        pendingChromeWindow = window
        pendingGroupMove = true
        pendingGroupOccupant = occupant != nil
        armPendingChromeTimeout()
        var message: [String: Any] = [
            "type": "moveChromeGroup",
            "bundleId": window.bundleId,
            "source": NativeJSON.boundsDict(window.bounds),
        ]
        if let occupant {
            message["target"] = NativeJSON.boundsDict(occupant.bounds)
        }
        bridge.broadcast(message)
    }

    private func handle(_ message: [String: Any], from client: Int32) {
        let type = message["type"] as? String ?? ""
        switch type {
        case "hello", "getStatus":
            bridge.send(NativeJSON.statusPayload(), to: client)
        case "setDisplaySlots":
            let displayId = message["displayId"] as? String ?? ""
            let slotCount = (message["slotCount"] as? NSNumber)?.intValue ?? (message["slotCount"] as? Int) ?? 2
            SlotStore.setSlotCount(slotCount, for: displayId)
            reloadSlots()
            bridge.send(NativeJSON.statusPayload(), to: client)
        case "chromeMerged":
            finishChromeMerge()
        case "chromeGroupMoved":
            finishChromeGroupMove(message)
        default:
            break
        }
    }

    private func finishChromeMerge() {
        guard !pendingGroupMove else { return }
        guard let slot = pendingChromeSlot else { return }
        let window = pendingChromeWindow
        clearPendingChrome()
        usleep(200_000)
        placeOccupant(of: slot, from: window)
        reloadSlots()
    }

    private func finishChromeGroupMove(_ message: [String: Any]) {
        guard pendingGroupMove, let slot = pendingChromeSlot else { return }
        let window = pendingChromeWindow
        let hadOccupant = pendingGroupOccupant
        clearPendingChrome()
        usleep(200_000)
        if hadOccupant {
            placeOccupant(of: slot, from: window)
        } else if Self.bool(message["placeSource"]) {
            if let window { WindowControl.place(window, in: slot) }
        } else if let bounds = Self.bounds(from: message["bounds"]),
                  let window,
                  let match = WindowControl.browserWindow(bundleId: window.bundleId, matching: bounds),
                  let axWindow = WindowControl.axWindow(pid: window.pid, matching: match.bounds)
        {
            WindowControl.place(
                FrontWindow(
                    pid: window.pid,
                    bundleId: window.bundleId,
                    windowID: match.windowID,
                    bounds: match.bounds,
                    axWindow: axWindow
                ),
                in: slot
            )
        }
        reloadSlots()
    }

    private func placeOccupant(of slot: SlotFrame, from window: FrontWindow?) {
        if let window,
           let occupant = WindowControl.occupant(
            of: slot,
            bundleId: window.bundleId,
            excluding: window.windowID
           ),
           let axWindow = WindowControl.axWindow(pid: window.pid, matching: occupant.bounds)
        {
            WindowControl.place(
                FrontWindow(
                    pid: window.pid,
                    bundleId: window.bundleId,
                    windowID: occupant.windowID,
                    bounds: occupant.bounds,
                    axWindow: axWindow
                ),
                in: slot
            )
        }
    }

    private func armPendingChromeTimeout() {
        pendingChromeToken += 1
        let token = pendingChromeToken
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            guard let self, self.pendingChromeToken == token else { return }
            self.clearPendingChrome()
        }
    }

    private func clearPendingChrome() {
        pendingChromeToken += 1
        pendingChromeSlot = nil
        pendingChromeWindow = nil
        pendingGroupMove = false
        pendingGroupOccupant = false
    }

    private static func bool(_ value: Any?) -> Bool {
        if let flag = value as? Bool { return flag }
        if let number = value as? NSNumber { return number.boolValue }
        return false
    }

    private static func bounds(from value: Any?) -> CGRect? {
        guard let dict = value as? [String: Any] else { return nil }
        let left = (dict["left"] as? NSNumber)?.doubleValue ?? dict["left"] as? Double
        let top = (dict["top"] as? NSNumber)?.doubleValue ?? dict["top"] as? Double
        let width = (dict["width"] as? NSNumber)?.doubleValue ?? dict["width"] as? Double
        let height = (dict["height"] as? NSNumber)?.doubleValue ?? dict["height"] as? Double
        guard let left, let top, let width, let height else { return nil }
        return CGRect(x: left, y: top, width: width, height: height)
    }
}
