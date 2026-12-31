import AppKit
import Foundation

struct MacSlot: Codable {
    var number: Int
    var desktop: Int
    var displayId: String
    var displayName: String
    var side: String
    var spaceId: String
    var label: String
}

struct SlotFrame {
    let slot: MacSlot
    let spaceId: UInt64
    let frame: CGRect
}

enum SlotStore {
    static var supportDir: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("PaletteMac", isDirectory: true)
    }

    static var socketPath: String {
        supportDir.appendingPathComponent("palette.sock").path
    }

    static var configPath: String {
        supportDir.appendingPathComponent("slots.json").path
    }

    static func ensureSupportDir() {
        try? FileManager.default.createDirectory(at: supportDir, withIntermediateDirectories: true)
    }

    static func slotCount(for displayId: String) -> Int {
        clampSlotCount(loadConfig()[displayId] ?? 2)
    }

    static func setSlotCount(_ count: Int, for displayId: String) {
        guard !displayId.isEmpty else { return }
        var config = loadConfig()
        config[displayId] = clampSlotCount(count)
        saveConfig(config)
    }

    static func clampSlotCount(_ count: Int) -> Int {
        (1...4).contains(count) ? count : 2
    }

    static func currentDisplays() -> [[String: Any]] {
        let screens = NSScreen.screens
        var seen = Set<String>()
        var displays: [[String: Any]] = []
        for space in desktopSpaces() {
            guard seen.insert(space.displayId).inserted else { continue }
            let screen = screen(for: space, screens: screens) ?? screens.first
            displays.append([
                "id": space.displayId,
                "name": screen?.localizedName ?? space.displayId,
                "slotCount": slotCount(for: space.displayId),
            ])
        }
        return displays
    }

    static func currentSlots() -> [SlotFrame] {
        let screens = NSScreen.screens
        let spaces = desktopSpaces()
        var slots: [SlotFrame] = []
        var number = 1

        for space in spaces {
            let screen = screen(for: space, screens: screens) ?? screens.first
            guard let screen else { continue }
            let visible = cgVisibleFrame(for: screen)
            let displayName = screen.localizedName
            let count = slotCount(for: space.displayId)
            let parts = slotParts(count: count, visible: visible, desktop: space.desktop, displayName: displayName)
            for (side, frame, label) in parts {
                let slot = MacSlot(
                    number: number,
                    desktop: space.desktop,
                    displayId: space.displayId,
                    displayName: displayName,
                    side: side,
                    spaceId: String(space.id),
                    label: label
                )
                slots.append(SlotFrame(slot: slot, spaceId: space.id, frame: frame))
                number += 1
            }
        }
        return slots
    }

    static func slot(number: Int) -> SlotFrame? {
        currentSlots().first { $0.slot.number == number }
    }

    private static func loadConfig() -> [String: Int] {
        ensureSupportDir()
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: configPath)),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let displays = object["displays"] as? [String: Any]
        else { return [:] }
        var result: [String: Int] = [:]
        for (id, value) in displays {
            if let count = value as? Int {
                result[id] = clampSlotCount(count)
            } else if let count = value as? NSNumber {
                result[id] = clampSlotCount(count.intValue)
            }
        }
        return result
    }

    private static func saveConfig(_ displays: [String: Int]) {
        ensureSupportDir()
        let payload: [String: Any] = ["displays": displays]
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys]) else {
            return
        }
        try? data.write(to: URL(fileURLWithPath: configPath), options: .atomic)
    }
}

func slotParts(count: Int, visible: CGRect, desktop: Int, displayName: String) -> [(String, CGRect, String)] {
    let prefix = "Desktop \(desktop) · \(displayName)"
    switch count {
    case 1:
        return [("full", visible, prefix)]
    case 3:
        let width = visible.width / 3
        return [
            ("left", CGRect(x: visible.minX, y: visible.minY, width: width, height: visible.height), "\(prefix) · left"),
            ("middle", CGRect(x: visible.minX + width, y: visible.minY, width: width, height: visible.height), "\(prefix) · middle"),
            ("right", CGRect(x: visible.minX + width * 2, y: visible.minY, width: visible.width - width * 2, height: visible.height), "\(prefix) · right"),
        ]
    case 4:
        let width = visible.width / 2
        let height = visible.height / 2
        let rightWidth = visible.width - width
        let bottomHeight = visible.height - height
        return [
            ("topLeft", CGRect(x: visible.minX, y: visible.minY, width: width, height: height), "\(prefix) · top left"),
            ("topRight", CGRect(x: visible.minX + width, y: visible.minY, width: rightWidth, height: height), "\(prefix) · top right"),
            ("bottomLeft", CGRect(x: visible.minX, y: visible.minY + height, width: width, height: bottomHeight), "\(prefix) · bottom left"),
            ("bottomRight", CGRect(x: visible.minX + width, y: visible.minY + height, width: rightWidth, height: bottomHeight), "\(prefix) · bottom right"),
        ]
    default:
        let width = visible.width / 2
        return [
            ("left", CGRect(x: visible.minX, y: visible.minY, width: width, height: visible.height), "\(prefix) · left"),
            ("right", CGRect(x: visible.minX + width, y: visible.minY, width: visible.width - width, height: visible.height), "\(prefix) · right"),
        ]
    }
}

func screen(for space: DesktopSpace, screens: [NSScreen]) -> NSScreen? {
    if space.displayId == "Main" { return NSScreen.main ?? screens.first }
    return screens.first { screen in
        displayUUID(for: screen) == space.displayId
            || String(displayID(for: screen) ?? 0) == space.displayId
    }
}

func displayID(for screen: NSScreen) -> CGDirectDisplayID? {
    (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value
}

func displayUUID(for screen: NSScreen) -> String? {
    guard let id = displayID(for: screen),
          let uuid = CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue()
    else { return nil }
    return CFUUIDCreateString(nil, uuid) as String
}

func cgVisibleFrame(for screen: NSScreen) -> CGRect {
    let visible = screen.visibleFrame
    let primaryHeight = NSScreen.screens.first(where: { $0.frame.origin == .zero })?.frame.height
        ?? NSScreen.main?.frame.height
        ?? visible.height
    return CGRect(
        x: visible.minX,
        y: primaryHeight - visible.maxY,
        width: visible.width,
        height: visible.height
    )
}

func cgFrame(fromAX ax: CGRect) -> CGRect {
    ax
}
