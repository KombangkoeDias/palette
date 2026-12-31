import Foundation

final class BridgeServer {
    private var listenFD: Int32 = -1
    private var clients: [Int32] = []
    private let acceptQueue = DispatchQueue(label: "com.palette.mac.bridge.accept")
    private let clientQueue = DispatchQueue(label: "com.palette.mac.bridge.client", attributes: .concurrent)
    private let clientsLock = NSLock()
    var onMessage: (([String: Any], Int32) -> Void)?

    func start() {
        SlotStore.ensureSupportDir()
        unlink(SlotStore.socketPath)
        listenFD = socket(AF_UNIX, SOCK_STREAM, 0)
        guard listenFD >= 0 else { return }

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        SlotStore.socketPath.withCString { path in
            withUnsafeMutableBytes(of: &addr.sun_path) { buffer in
                buffer.initializeMemory(as: CChar.self, repeating: 0)
                path.withMemoryRebound(to: CChar.self, capacity: SlotStore.socketPath.utf8.count) { src in
                    _ = memcpy(buffer.baseAddress, src, min(SlotStore.socketPath.utf8.count, buffer.count - 1))
                }
            }
        }

        let size = socklen_t(MemoryLayout<sockaddr_un>.size)
        let bindResult = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(listenFD, $0, size)
            }
        }
        guard bindResult == 0, listen(listenFD, 8) == 0 else { return }

        acceptQueue.async { [weak self] in
            self?.acceptLoop()
        }
    }

    func broadcast(_ message: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: message),
              var line = String(data: data, encoding: .utf8)
        else { return }
        line.append("\n")
        let payload = Array(line.utf8)
        for client in snapshotClients() {
            payload.withUnsafeBytes { buffer in
                _ = write(client, buffer.baseAddress, buffer.count)
            }
        }
    }

    func send(_ message: [String: Any], to client: Int32) {
        guard let data = try? JSONSerialization.data(withJSONObject: message),
              var line = String(data: data, encoding: .utf8)
        else { return }
        line.append("\n")
        let payload = Array(line.utf8)
        payload.withUnsafeBytes { buffer in
            _ = write(client, buffer.baseAddress, buffer.count)
        }
    }

    private func acceptLoop() {
        while listenFD >= 0 {
            let client = accept(listenFD, nil, nil)
            if client < 0 { continue }
            clientsLock.lock()
            clients.append(client)
            clientsLock.unlock()
            readLoop(client)
        }
    }

    private func readLoop(_ client: Int32) {
        clientQueue.async { [weak self] in
            var buffer = [UInt8](repeating: 0, count: 4096)
            var pending = Data()
            while true {
                let n = read(client, &buffer, buffer.count)
                if n <= 0 { break }
                pending.append(buffer, count: n)
                while let range = pending.firstRange(of: Data([0x0A])) {
                    let line = pending.subdata(in: pending.startIndex..<range.lowerBound)
                    pending.removeSubrange(pending.startIndex...range.lowerBound)
                    if let object = try? JSONSerialization.jsonObject(with: line) as? [String: Any] {
                        DispatchQueue.main.async {
                            self?.onMessage?(object, client)
                        }
                    }
                }
            }
            close(client)
            self?.removeClient(client)
        }
    }

    private func snapshotClients() -> [Int32] {
        clientsLock.lock()
        defer { clientsLock.unlock() }
        return clients
    }

    private func removeClient(_ client: Int32) {
        clientsLock.lock()
        clients.removeAll { $0 == client }
        clientsLock.unlock()
    }
}

enum NativeJSON {
    static func statusPayload() -> [String: Any] {
        [
            "type": "status",
            "connected": true,
            "trusted": WindowControl.isTrusted(prompt: false),
            "slots": SlotStore.currentSlots().map { slotDict($0.slot) },
            "displays": SlotStore.currentDisplays(),
        ]
    }

    static func slotDict(_ slot: MacSlot) -> [String: Any] {
        [
            "number": slot.number,
            "desktop": slot.desktop,
            "displayId": slot.displayId,
            "displayName": slot.displayName,
            "side": slot.side,
            "spaceId": slot.spaceId,
            "label": slot.label,
        ]
    }

    static func boundsDict(_ bounds: CGRect) -> [String: Any] {
        [
            "left": Int(bounds.minX.rounded()),
            "top": Int(bounds.minY.rounded()),
            "width": Int(bounds.width.rounded()),
            "height": Int(bounds.height.rounded()),
        ]
    }
}
