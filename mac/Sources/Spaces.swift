import AppKit
import Foundation

enum SLSSpaceMask: Int32 {
    case allManaged = 7
}

struct DesktopSpace {
    let id: UInt64
    let desktop: Int
    let displayId: String
    let isCurrent: Bool
}

enum SkyLight {
    static let objcMessageSend: UnsafeMutableRawPointer? = {
        guard let handle = dlopen(nil, RTLD_LAZY) else { return nil }
        return dlsym(handle, "objc_msgSend")
    }()

    static func perform(_ operation: AnyObject) -> AnyObject? {
        guard let objcMessageSend else { return nil }
        let selector = NSSelectorFromString("performWithWMBridgeDelegate")
        guard operation.responds(to: selector) else { return nil }
        typealias Fn = @convention(c) (AnyObject, Selector) -> AnyObject?
        return unsafeBitCast(objcMessageSend, to: Fn.self)(operation, selector)
    }

    static func allocate(_ cls: NSObject.Type) -> AnyObject? {
        guard let objcMessageSend else { return nil }
        typealias Fn = @convention(c) (AnyClass, Selector) -> AnyObject?
        return unsafeBitCast(objcMessageSend, to: Fn.self)(cls, NSSelectorFromString("alloc"))
    }

    static func copyDisplays() -> [NSDictionary] {
        guard let cls = NSClassFromString("SLSBridgedCopyManagedDisplaySpacesOperation") as? NSObject.Type else {
            return []
        }
        let operation = cls.init()
        return perform(operation)?.value(forKey: "propertyListArray") as? [NSDictionary] ?? []
    }

    static func spaces(for windowID: CGWindowID) -> [UInt64] {
        guard let objcMessageSend,
              let cls = NSClassFromString("SLSBridgedCopySpacesForWindowsOperation") as? NSObject.Type,
              let allocated = allocate(cls)
        else { return [] }
        typealias InitFn = @convention(c) (AnyObject, Selector, Int32, NSArray) -> AnyObject?
        guard let operation = unsafeBitCast(objcMessageSend, to: InitFn.self)(
            allocated,
            NSSelectorFromString("initWithOptions:windows:"),
            SLSSpaceMask.allManaged.rawValue,
            [NSNumber(value: windowID)] as NSArray
        ),
            let result = perform(operation),
            let numbers = result.value(forKey: "numbers") as? [NSNumber]
        else { return [] }
        return numbers.map { UInt64(truncating: $0) }
    }

    static func move(_ windowID: CGWindowID, to spaceID: UInt64) -> Bool {
        if spaces(for: windowID).contains(spaceID) { return true }
        if moveBridged(windowID, to: spaceID) {
            usleep(250_000)
            if spaces(for: windowID).contains(spaceID) { return true }
        }
        return moveWithDock(windowID, to: spaceID)
    }

    static func switchTo(spaceID: UInt64, displayId: String) {
        let display = displaySpaces(displayId)
        if display.current == spaceID { return }

        // SLSManagedDisplaySetCurrentSpace alone changes the current Space
        // without hiding the previous one, so windows from both desktops stay
        // painted until a real Mission Control switch. Match the Dock: show
        // the destination, make it current, then hide the others.
        let shown = bridgedSpaces("SLSBridgedShowSpacesOperation", [spaceID])
        let switched = bridgedSetCurrent(displayId: display.identifier, spaceID: spaceID)
        let others = display.ids.filter { $0 != spaceID }
        let hidden = others.isEmpty || bridgedSpaces("SLSBridgedHideSpacesOperation", others)
        if shown && switched && hidden { return }

        if display.current != spaceID {
            _ = bridgedSetCurrent(displayId: display.identifier, spaceID: spaceID)
        }
        if !others.isEmpty {
            _ = bridgedSpaces("SLSBridgedHideSpacesOperation", others)
        }
    }

    private static func displaySpaces(_ displayId: String) -> (identifier: String, current: UInt64?, ids: [UInt64]) {
        let displays = copyDisplays()
        let match = displays.first { ($0["Display Identifier"] as? String) == displayId } ?? displays.first
        let identifier = (match?["Display Identifier"] as? String) ?? displayId
        let current = spaceID(from: match?["Current Space"] as? NSDictionary)
        let ids = (match?["Spaces"] as? [NSDictionary] ?? []).compactMap { spaceID(from: $0) }
        return (identifier, current, ids)
    }

    private static func bridgedSpaces(_ className: String, _ spaceIDs: [UInt64]) -> Bool {
        guard let objcMessageSend,
              let cls = NSClassFromString(className) as? NSObject.Type,
              cls.instancesRespond(to: NSSelectorFromString("initWithSpaces:")),
              let allocated = allocate(cls)
        else { return false }
        typealias InitFn = @convention(c) (AnyObject, Selector, NSArray) -> AnyObject?
        guard let operation = unsafeBitCast(objcMessageSend, to: InitFn.self)(
            allocated,
            NSSelectorFromString("initWithSpaces:"),
            spaceIDs.map { NSNumber(value: $0) } as NSArray
        ) else { return false }
        _ = perform(operation)
        return true
    }

    private static func bridgedSetCurrent(displayId: String, spaceID: UInt64) -> Bool {
        guard let objcMessageSend,
              let cls = NSClassFromString("SLSBridgedManagedDisplaySetCurrentSpaceOperation") as? NSObject.Type,
              cls.instancesRespond(to: NSSelectorFromString("initWithDisplayIdentifier:spaceID:")),
              let allocated = allocate(cls)
        else { return false }
        typealias InitFn = @convention(c) (AnyObject, Selector, NSString, UInt64) -> AnyObject?
        guard let operation = unsafeBitCast(objcMessageSend, to: InitFn.self)(
            allocated,
            NSSelectorFromString("initWithDisplayIdentifier:spaceID:"),
            displayId as NSString,
            spaceID
        ) else { return false }
        _ = perform(operation)
        return true
    }

    private static func moveBridged(_ windowID: CGWindowID, to spaceID: UInt64) -> Bool {
        guard let objcMessageSend,
              let cls = NSClassFromString("SLSBridgedMoveWindowsToManagedSpaceOperation") as? NSObject.Type,
              cls.instancesRespond(to: NSSelectorFromString("initWithWindows:spaceID:")),
              let allocated = allocate(cls)
        else { return false }
        typealias InitFn = @convention(c) (AnyObject, Selector, NSArray, UInt64) -> AnyObject?
        guard let operation = unsafeBitCast(objcMessageSend, to: InitFn.self)(
            allocated,
            NSSelectorFromString("initWithWindows:spaceID:"),
            [NSNumber(value: windowID)] as NSArray,
            spaceID
        ) else { return false }
        _ = perform(operation)
        return true
    }

    /// Fallback for macOS 27.3+, where WindowManager rejects bridged moves.
    private static func moveWithDock(_ windowID: CGWindowID, to spaceID: UInt64) -> Bool {
        guard let handle = dlopen("/System/Library/Frameworks/ApplicationServices.framework/Frameworks/HIServices.framework/HIServices", RTLD_LAZY),
              let symbol = dlsym(handle, "CoreDockSendDragWindowMessage")
        else { return false }
        typealias Send = @convention(c) (Int32, CGWindowID) -> Void
        let send = unsafeBitCast(symbol, to: Send.self)

        let desktops = desktopSpaces()
        guard let targetIndex = desktops.firstIndex(where: { $0.id == spaceID }) else { return false }
        let desktopNumber = desktops[targetIndex].desktop
        guard desktopNumber >= 1, desktopNumber <= 16 else { return false }

        send(1, windowID)
        defer { send(2, windowID) }

        // Symbolic hotkeys 118... are Switch to Desktop 1...
        postSymbolicHotkey(UInt32(117 + desktopNumber))
        for _ in 0..<20 {
            usleep(50_000)
            if spaces(for: windowID).contains(spaceID) { return true }
        }
        return spaces(for: windowID).contains(spaceID)
    }

    private static func postSymbolicHotkey(_ hotkey: UInt32) {
        typealias MainFn = @convention(c) () -> Int32
        typealias PostFn = @convention(c) (Int32, UInt32) -> Int32
        guard let handle = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY),
              let mainSym = dlsym(handle, "SLSMainConnectionID"),
              let postSym = dlsym(handle, "SLSPostSymbolicHotKey")
                ?? dlsym(handle, "CGSPostSymbolicHotKey")
        else { return }
        let main = unsafeBitCast(mainSym, to: MainFn.self)
        let post = unsafeBitCast(postSym, to: PostFn.self)
        _ = post(main(), hotkey)
    }
}

func desktopSpaces() -> [DesktopSpace] {
    var result: [DesktopSpace] = []
    var desktop = 1
    for display in SkyLight.copyDisplays() {
        let displayId = display["Display Identifier"] as? String ?? "Main"
        let currentId = spaceID(from: display["Current Space"] as? NSDictionary)
        let spaces = display["Spaces"] as? [NSDictionary] ?? []
        for space in spaces {
            let type = (space["type"] as? NSNumber)?.intValue ?? 0
            guard type == 0, let id = spaceID(from: space) else { continue }
            result.append(
                DesktopSpace(
                    id: id,
                    desktop: desktop,
                    displayId: displayId,
                    isCurrent: id == currentId
                )
            )
            desktop += 1
        }
    }
    return result
}

private func spaceID(from dictionary: NSDictionary?) -> UInt64? {
    if let value = (dictionary?["ManagedSpaceID"] as? NSNumber)?.uint64Value { return value }
    return (dictionary?["id64"] as? NSNumber)?.uint64Value
}
