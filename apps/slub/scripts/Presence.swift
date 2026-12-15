// Per-login supervisor. No polling, command-line matching or second Slub server.
// launchd restarts this job on failure, with a throttle for repeated startup crashes.
import AppKit

let bundle = URL(fileURLWithPath: "/Applications/Slub Code.app", isDirectory: true)
let home = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".slub")
let stop = home.appendingPathComponent("menu-bar-quit")
let lock = home.appendingPathComponent("switch-over.lock/pid")
var observation: DispatchSourceProcess?

func updating() -> Bool {
    guard let text = try? String(contentsOf: lock, encoding: .utf8),
          let pid = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)), pid > 1 else { return false }
    return kill(pid, 0) == 0
}

func watch(_ app: NSRunningApplication) {
    let pid = app.processIdentifier
    guard pid > 1, !app.isTerminated else { exit(1) }
    let source = DispatchSource.makeProcessSource(identifier: pid, eventMask: .exit, queue: .main)
    observation = source
    source.setEventHandler {
        // Stop until the next login or a manual reopen only for this exact app's full quit.
        let intentional = (try? String(contentsOf: stop, encoding: .utf8)) == String(pid)
        if intentional { exit(0) }
        // launcherWatch polls every two seconds and allows five seconds to drain.
        // Launching immediately can leave the replacement stuck on the old home lock.
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { exit(1) }
    }
    source.setRegistrationHandler { if app.isTerminated { exit(1) } }
    source.resume()
}

func start() {
    if let current = NSRunningApplication.runningApplications(withBundleIdentifier: "ca.mattmurphy.slub")
        .first(where: { $0.bundleURL?.standardizedFileURL == bundle && !$0.isTerminated }) {
        watch(current)
        return
    }
    // The installer owns both the replacement and the relaunch, including rollback.
    if updating() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: start)
        return
    }
    let config = NSWorkspace.OpenConfiguration()
    config.activates = false
    config.hides = true
    config.arguments = ["--slub-background"]
    NSWorkspace.shared.openApplication(at: bundle, configuration: config) { app, _ in
        DispatchQueue.main.async {
            guard let app, app.bundleURL?.standardizedFileURL == bundle else { exit(1) }
            watch(app)
        }
    }
}
start()
RunLoop.main.run()
