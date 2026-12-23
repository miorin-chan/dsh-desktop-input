import AppKit

let arguments = CommandLine.arguments
let selfTest = arguments.count == 3 && arguments[2] == "--self-test"
guard (arguments.count == 2 || selfTest), arguments[1].hasPrefix("/") else { fail("Expected absolute panel path") }
if !selfTest {
    // Watch for Host shutdown even while the UI is still starting.
    DispatchQueue.global().async {
        var byte: UInt8 = 0
        while true {
            let count = Darwin.read(STDIN_FILENO, &byte, 1)
            if count == 0 || (count < 0 && errno != EINTR) { Darwin._exit(0) }
        }
    }
}
guard let script = try? String(contentsOfFile: arguments[1], encoding: .utf8) else { fail("Cannot read panel script") }
let app = NSApplication.shared
app.setActivationPolicy(selfTest ? .prohibited : .accessory)
let helper = DesktopInput(script: script)
if selfTest {
    helper.exercise()
    print("PASS")
} else {
    helper.start()
    app.run()
}
