import AppKit
import Foundation

func readMessage() -> [String: Any]? {
    var lengthBytes = [UInt8](repeating: 0, count: 4)
    let header = FileHandle.standardInput.readData(ofLength: 4)
    guard header.count == 4 else { return nil }
    header.copyBytes(to: &lengthBytes, count: 4)
    let length = Int(UInt32(lengthBytes[0]) | UInt32(lengthBytes[1]) << 8 | UInt32(lengthBytes[2]) << 16 | UInt32(lengthBytes[3]) << 24)
    guard length > 0, length < 1_000_000 else { return nil }
    let body = FileHandle.standardInput.readData(ofLength: length)
    guard body.count == length else { return nil }
    return (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
}

func writeMessage(_ message: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: message) else { return }
    var length = UInt32(data.count).littleEndian
    let header = Data(bytes: &length, count: 4)
    FileHandle.standardOutput.write(header)
    FileHandle.standardOutput.write(data)
}

func connectSocket() -> Int32 {
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { return -1 }
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    let path = SlotStore.socketPath
    path.withCString { cPath in
        withUnsafeMutableBytes(of: &addr.sun_path) { buffer in
            buffer.initializeMemory(as: CChar.self, repeating: 0)
            _ = memcpy(buffer.baseAddress, cPath, min(strlen(cPath), buffer.count - 1))
        }
    }
    let size = socklen_t(MemoryLayout<sockaddr_un>.size)
    let result = withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            connect(fd, $0, size)
        }
    }
    if result == 0 { return fd }
    close(fd)
    return -1
}

func parentBundleId() -> String {
    NSRunningApplication(processIdentifier: getppid())?.bundleIdentifier ?? ""
}

func shouldForwardToBrowser(_ message: [String: Any], parentBundle: String) -> Bool {
    let type = message["type"] as? String ?? ""
    guard type == "mergeChrome" || type == "moveChromeGroup" else { return true }
    guard let bundleId = message["bundleId"] as? String, !bundleId.isEmpty, !parentBundle.isEmpty else {
        return true
    }
    return bundleId == parentBundle
}

func writeLine(_ fd: Int32, _ message: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: message),
          var line = String(data: data, encoding: .utf8)
    else { return }
    line.append("\n")
    let payload = Array(line.utf8)
    payload.withUnsafeBytes { buffer in
        _ = write(fd, buffer.baseAddress, buffer.count)
    }
}

final class HostSocket {
    private let lock = NSLock()
    private var fd: Int32 = -1

    func current() -> Int32 {
        lock.lock()
        defer { lock.unlock() }
        return fd
    }

    func set(_ next: Int32) {
        lock.lock()
        fd = next
        lock.unlock()
    }
}

@main
enum NativeHostMain {
    static func main() {
        SlotStore.ensureSupportDir()
        let hostSocket = HostSocket()
        let parentBundle = parentBundleId()
        let socketQueue = DispatchQueue(label: "com.palette.mac.host.socket")
        socketQueue.async {
            while true {
                let socketFD = connectSocket()
                if socketFD < 0 {
                    hostSocket.set(-1)
                    Thread.sleep(forTimeInterval: 0.4)
                    continue
                }
                hostSocket.set(socketFD)
                writeLine(socketFD, ["type": "hello"])

                var buffer = [UInt8](repeating: 0, count: 4096)
                var pending = Data()
                while true {
                    let n = read(socketFD, &buffer, buffer.count)
                    if n <= 0 { break }
                    pending.append(buffer, count: n)
                    while let range = pending.firstRange(of: Data([0x0A])) {
                        let line = pending.subdata(in: pending.startIndex..<range.lowerBound)
                        pending.removeSubrange(pending.startIndex...range.lowerBound)
                        if let object = try? JSONSerialization.jsonObject(with: line) as? [String: Any] {
                            if shouldForwardToBrowser(object, parentBundle: parentBundle) {
                                writeMessage(object)
                            }
                        }
                    }
                }
                hostSocket.set(-1)
                close(socketFD)
            }
        }

        while let message = readMessage() {
            let socketFD = hostSocket.current()
            if socketFD >= 0 {
                writeLine(socketFD, message)
            } else if (message["type"] as? String) == "getStatus" {
                writeMessage(["type": "status", "connected": false, "trusted": false, "slots": [], "displays": []])
            }
        }
    }
}
