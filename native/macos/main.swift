import AppKit

let arguments = CommandLine.arguments
let selfTest = arguments.count == 3 && arguments[2] == "--self-test"
guard (arguments.count == 2 || selfTest), arguments[1].hasPrefix("/") else { fail("Expected absolute panel path") }
guard let script = try? String(contentsOfFile: arguments[1], encoding: .utf8) else { fail("Cannot read panel script") }
let app = NSApplication.shared
app.setActivationPolicy(selfTest ? .prohibited : .accessory)
let helper = DesktopInput(script: script, test: selfTest ? Exercise() : nil)
if !selfTest { helper.pipe.watch() }
app.run()
