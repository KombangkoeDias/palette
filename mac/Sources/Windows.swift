import AppKit
import ApplicationServices
import Foundation

struct FrontWindow {
    let pid: pid_t
    let bundleId: String
    let windowID: CGWindowID
    let bounds: CGRect
    let axWindow: AXUIElement
}

enum WindowControl {
    static func isTrusted(prompt: Bool) -> Bool {
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: prompt] as CFDictionary
        return AXIsProcessTrustedWithOptions(options)
    }

    static func frontWindow() -> FrontWindow? {
        guard let app = NSWorkspace.shared.frontmostApplication else { return nil }
        let pid = app.processIdentifier
        let axApp = AXUIElementCreateApplication(pid)
        var focused: AnyObject?
        guard AXUIElementCopyAttributeValue(axApp, kAXFocusedWindowAttribute as CFString, &focused) == .success,
              let axWindow = focused
        else { return nil }

        let bounds = axBounds(axWindow as! AXUIElement) ?? .zero
        guard let windowID = cgWindowID(pid: pid, bounds: bounds) else { return nil }
        return FrontWindow(
            pid: pid,
            bundleId: app.bundleIdentifier ?? "",
            windowID: windowID,
            bounds: bounds,
            axWindow: axWindow as! AXUIElement
        )
    }

    static func isMergeableBrowser(_ bundleId: String) -> Bool {
        switch bundleId {
        case "com.google.Chrome",
             "com.google.Chrome.beta",
             "com.google.Chrome.canary",
             "org.chromium.Chromium",
             "com.brave.Browser",
             "com.brave.Browser.beta",
             "com.brave.Browser.nightly",
             "com.brave.Browser.dev":
            return true
        default:
            return false
        }
    }

    static func browserWindows(bundleId: String) -> [(windowID: CGWindowID, bounds: CGRect, spaceIds: [UInt64])] {
        let info = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        var windows: [(CGWindowID, CGRect, [UInt64])] = []
        for entry in info {
            guard let pid = entry[kCGWindowOwnerPID as String] as? pid_t else { continue }
            guard NSRunningApplication(processIdentifier: pid)?.bundleIdentifier == bundleId else { continue }
            let layer = entry[kCGWindowLayer as String] as? Int ?? 0
            guard layer == 0 else { continue }
            guard let id = entry[kCGWindowNumber as String] as? CGWindowID else { continue }
            guard let boundsDict = entry[kCGWindowBounds as String] as? [String: CGFloat] else { continue }
            let bounds = CGRect(
                x: boundsDict["X"] ?? 0,
                y: boundsDict["Y"] ?? 0,
                width: boundsDict["Width"] ?? 0,
                height: boundsDict["Height"] ?? 0
            )
            if bounds.width < 100 || bounds.height < 100 { continue }
            windows.append((id, bounds, SkyLight.spaces(for: id)))
        }
        return windows
    }

    static func occupies(_ window: FrontWindow, slot: SlotFrame) -> Bool {
        let spaces = SkyLight.spaces(for: window.windowID)
        if !spaces.isEmpty && !spaces.contains(slot.spaceId) { return false }
        return overlapRatio(window.bounds, slot.frame) >= 0.35
    }

    static func browserWindow(
        bundleId: String,
        matching bounds: CGRect
    ) -> (windowID: CGWindowID, bounds: CGRect)? {
        var best: (CGWindowID, CGRect, CGFloat)?
        for window in browserWindows(bundleId: bundleId) {
            let delta = abs(window.bounds.minX - bounds.minX)
                + abs(window.bounds.minY - bounds.minY)
                + abs(window.bounds.width - bounds.width)
                + abs(window.bounds.height - bounds.height)
            if best == nil || delta < best!.2 {
                best = (window.windowID, window.bounds, delta)
            }
        }
        guard let best, best.2 < 96 else { return nil }
        return (best.0, best.1)
    }

    static func occupant(
        of slot: SlotFrame,
        bundleId: String,
        excluding windowID: CGWindowID?
    ) -> (windowID: CGWindowID, bounds: CGRect)? {
        for window in browserWindows(bundleId: bundleId) {
            if window.windowID == windowID { continue }
            if !window.spaceIds.isEmpty && !window.spaceIds.contains(slot.spaceId) { continue }
            if overlapRatio(window.bounds, slot.frame) >= 0.35 {
                return (window.windowID, window.bounds)
            }
        }
        return nil
    }

    static func place(_ window: FrontWindow, in slot: SlotFrame) {
        _ = SkyLight.move(window.windowID, to: slot.spaceId)
        setFrame(window.axWindow, slot.frame)
        SkyLight.switchTo(spaceID: slot.spaceId, displayId: slot.slot.displayId)
        NSRunningApplication(processIdentifier: window.pid)?.activate()
    }

    static func setFrame(_ axWindow: AXUIElement, _ frame: CGRect) {
        var position = CGPoint(x: frame.minX, y: frame.minY)
        var size = CGSize(width: frame.width, height: frame.height)
        if let positionValue = AXValueCreate(.cgPoint, &position) {
            AXUIElementSetAttributeValue(axWindow, kAXPositionAttribute as CFString, positionValue)
        }
        if let sizeValue = AXValueCreate(.cgSize, &size) {
            AXUIElementSetAttributeValue(axWindow, kAXSizeAttribute as CFString, sizeValue)
        }
    }

    static func axWindow(pid: pid_t, matching bounds: CGRect) -> AXUIElement? {
        let axApp = AXUIElementCreateApplication(pid)
        var value: AnyObject?
        guard AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &value) == .success,
              let windows = value as? [AXUIElement]
        else { return nil }
        return windows.first { window in
            guard let other = axBounds(window) else { return false }
            return abs(other.minX - bounds.minX) < 8 && abs(other.minY - bounds.minY) < 8
        }
    }

    static func axBounds(_ window: AXUIElement) -> CGRect? {
        var positionValue: AnyObject?
        var sizeValue: AnyObject?
        guard AXUIElementCopyAttributeValue(window, kAXPositionAttribute as CFString, &positionValue) == .success,
              AXUIElementCopyAttributeValue(window, kAXSizeAttribute as CFString, &sizeValue) == .success
        else { return nil }
        var position = CGPoint.zero
        var size = CGSize.zero
        AXValueGetValue(positionValue as! AXValue, .cgPoint, &position)
        AXValueGetValue(sizeValue as! AXValue, .cgSize, &size)
        return CGRect(origin: position, size: size)
    }

    static func cgWindowID(pid: pid_t, bounds: CGRect) -> CGWindowID? {
        let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        var best: (CGWindowID, CGFloat)?
        for entry in info {
            guard (entry[kCGWindowOwnerPID as String] as? pid_t) == pid else { continue }
            guard let id = entry[kCGWindowNumber as String] as? CGWindowID else { continue }
            guard let boundsDict = entry[kCGWindowBounds as String] as? [String: CGFloat] else { continue }
            let other = CGRect(
                x: boundsDict["X"] ?? 0,
                y: boundsDict["Y"] ?? 0,
                width: boundsDict["Width"] ?? 0,
                height: boundsDict["Height"] ?? 0
            )
            let delta = abs(other.minX - bounds.minX) + abs(other.minY - bounds.minY)
            if best == nil || delta < best!.1 { best = (id, delta) }
        }
        return best?.0
    }

    static func overlapRatio(_ a: CGRect, _ b: CGRect) -> CGFloat {
        let intersection = a.intersection(b)
        if intersection.isNull || intersection.isEmpty { return 0 }
        let area = a.width * a.height
        guard area > 0 else { return 0 }
        return (intersection.width * intersection.height) / area
    }
}
