import Foundation
import IOKit

// AppleSMC's read-only user-client protocol uses an 80-byte request and response.
private struct MacTemperatureReader {
  let connection: io_connect_t

  init?() {
    let service = IOServiceGetMatchingService(mach_port_t(MACH_PORT_NULL), IOServiceMatching("AppleSMC"))
    guard service != IO_OBJECT_NULL else { return nil }
    defer { IOObjectRelease(service) }

    var connection: io_connect_t = 0
    guard IOServiceOpen(service, mach_task_self_, 0, &connection) == KERN_SUCCESS else { return nil }
    self.connection = connection
  }

  func temperature(for key: String) -> Double? {
    let code = key.utf8.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
    guard let info = request(key: code, command: 9),
          info.withUnsafeBytes({ $0.loadUnaligned(fromByteOffset: 28, as: UInt32.self) }) == 4,
          info.withUnsafeBytes({ $0.loadUnaligned(fromByteOffset: 32, as: UInt32.self) }) == 0x666c7420,
          let response = request(key: code, command: 5, dataSize: 4)
    else { return nil }

    let value = Double(response.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: 48, as: Float.self) })
    return (1...125).contains(value) ? value : nil
  }

  private func request(key: UInt32, command: UInt8, dataSize: UInt32 = 0) -> [UInt8]? {
    var request = [UInt8](repeating: 0, count: 80)
    var response = [UInt8](repeating: 0, count: 80)
    request.withUnsafeMutableBytes { bytes in
      bytes.storeBytes(of: key, as: UInt32.self)
      bytes.storeBytes(of: dataSize, toByteOffset: 28, as: UInt32.self)
      bytes[42] = command
    }
    var responseSize = response.count
    let result = request.withUnsafeBytes { input in
      response.withUnsafeMutableBytes { output in
        IOConnectCallStructMethod(connection, 2, input.baseAddress, input.count, output.baseAddress, &responseSize)
      }
    }
    guard result == KERN_SUCCESS, responseSize == response.count, response[40] == 0 else { return nil }
    return response
  }
}

struct ChipTemperatures: Encodable {
  let efficiency: [Double?]
  let performance: [Double?]
  let gpu: [Double?]

  static func read() -> Self? {
    // These keys are validated on the base M4 Mac mini. Other SoCs can use
    // the same keys for different locations, so check the hardware model.
    var model = [CChar](repeating: 0, count: 64)
    var size = model.count
    guard sysctlbyname("hw.model", &model, &size, nil, 0) == 0,
          String(cString: model) == "Mac16,10",
          let reader = MacTemperatureReader()
    else { return nil }
    defer { IOServiceClose(reader.connection) }

    // The last two efficiency readings are additional probes in the E-core region.
    // The GPU keys select one measurement per probe pair.
    return Self(
      efficiency: ["Te05", "Te09", "Te0H", "Te0S", "Te0U", "Te0W"].map(reader.temperature(for:)),
      performance: ["Tp01", "Tp05", "Tp09", "Tp0D"].map(reader.temperature(for:)),
      gpu: ["Tg0D", "Tg0H", "Tg0L", "Tg0P", "Tg0V", "Tg0Y", "Tg0e", "Tg0k", "Tg0n"].map(reader.temperature(for:))
    )
  }
}
