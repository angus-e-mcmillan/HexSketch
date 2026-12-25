// Hands and eyes for trying the Mac app on a real Mac: keys, mouse, trackpad
// pinch and scroll go in as the system's own events, and what the app shows is
// read back through Accessibility, as a screen reader would.
//
//   drive key cmd+shift+z      drive type "caffeine"
//   drive click X Y [right|double]   drive drag X1 Y1 X2 Y2   drive move X Y
//   drive pinch X Y FACTOR     drive scroll X Y DY
//   drive win                  drive text        drive menu View Appearance Dark
//   drive menus Edit           drive press "Button title"
//
// X and Y are points from the top left of the app's front window.
import AppKit
import ApplicationServices

let args = Array(CommandLine.arguments.dropFirst())
func fail(_ s: String) -> Never { FileHandle.standardError.write((s + "\n").data(using: .utf8)!); exit(1) }
let src = CGEventSource(stateID: .hidSystemState)
func nap(_ ms: Int) { usleep(UInt32(ms * 1000)) }
func app() -> NSRunningApplication {
  guard let a = NSRunningApplication.runningApplications(withBundleIdentifier: "com.hexsketch.desktop").first else { fail("HexSketch is not running") }
  return a
}
func attr(_ e: AXUIElement, _ name: String) -> AnyObject? { var v: AnyObject?; return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil }
func kids(_ e: AXUIElement) -> [AXUIElement] { attr(e, "AXChildren") as? [AXUIElement] ?? [] }
func str(_ e: AXUIElement, _ n: String) -> String { (attr(e, n) as? String) ?? ((attr(e, n) as? NSNumber)?.stringValue ?? "") }
func axApp() -> AXUIElement { AXUIElementCreateApplication(app().processIdentifier) }
func frame(_ e: AXUIElement) -> CGRect {
  var p = CGPoint.zero, s = CGSize.zero
  if let v = attr(e, "AXPosition") { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
  if let v = attr(e, "AXSize") { AXValueGetValue(v as! AXValue, .cgSize, &s) }
  return CGRect(origin: p, size: s)
}
// Going in and out of full screen, the system adds windows of its own that are nobody's to use.
func windows() -> [AXUIElement] { (attr(axApp(), "AXWindows") as? [AXUIElement] ?? []).filter { str($0, "AXSubrole") != "AXUnknown" } }
func origin() -> CGPoint { windows().first.map { frame($0).origin } ?? .zero }
func at(_ i: Int) -> CGPoint { let o = origin(); return CGPoint(x: o.x + (Double(args[i]) ?? 0), y: o.y + (Double(args[i + 1]) ?? 0)) }

let codes: [String: CGKeyCode] = ["a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,"b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,"1":18,"2":19,"3":20,"4":21,"6":22,"5":23,"=":24,"9":25,"7":26,"-":27,"8":28,"0":29,"]":30,"o":31,"u":32,"[":33,"i":34,"p":35,"return":36,"l":37,"j":38,"'":39,"k":40,";":41,"\\":42,",":43,"/":44,"n":45,"m":46,".":47,"tab":48,"space":49," ":49,"`":50,"delete":51,"escape":53,"left":123,"right":124,"down":125,"up":126]
func press(_ code: CGKeyCode, _ flags: CGEventFlags, _ text: String? = nil) {
  for down in [true, false] {
    let e = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: down)!
    e.flags = flags
    if let t = text { let u = Array(t.utf16); e.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u) }
    e.post(tap: .cghidEventTap); nap(25)
  }
}
func mouse(_ type: CGEventType, _ p: CGPoint, _ b: CGMouseButton = .left, _ n: Int64 = 1) {
  let e = CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: p, mouseButton: b)!
  e.setIntegerValueField(.mouseEventClickState, value: n); e.post(tap: .cghidEventTap); nap(30)
}
func menuItem(_ path: [String]) -> AXUIElement {
  guard let bar = attr(axApp(), "AXMenuBar") else { fail("no menu bar") }
  var here = bar as! AXUIElement
  for name in path {
    var under = kids(here)
    if let m = under.first, str(m, "AXRole") == "AXMenu" { under = kids(m) }
    guard let next = under.first(where: { str($0, "AXTitle") == name }) else { fail("no menu item \(name) in \(under.map { str($0, "AXTitle") })") }
    here = next
  }
  return here
}
func walk(_ e: AXUIElement, _ depth: Int, _ f: (AXUIElement, Int) -> Void) { if depth > 40 { return }; f(e, depth); for k in kids(e) { walk(k, depth + 1, f) } }

guard let cmd = args.first else { fail("nothing to do") }
switch cmd {
case "trusted": print(AXIsProcessTrusted(), CGPreflightPostEventAccess(), CGPreflightScreenCaptureAccess())
case "key":
  var parts = args[1].lowercased().components(separatedBy: "+"); let k = parts.removeLast(); var f: CGEventFlags = []
  for p in parts { f.insert(p == "cmd" ? .maskCommand : p == "shift" ? .maskShift : p == "alt" ? .maskAlternate : .maskControl) }
  guard let c = codes[k] else { fail("no key \(k)") }
  press(c, f)
case "type": for ch in args[1] { let s = String(ch), low = s.lowercased(); press(codes[low] ?? 0, s != low ? .maskShift : [], s); nap(15) }
case "move": mouse(.mouseMoved, at(1))
case "click":
  let p = at(1), how = args.count > 3 ? args[3] : ""
  mouse(.mouseMoved, p); nap(60)
  if how == "right" { mouse(.rightMouseDown, p, .right); mouse(.rightMouseUp, p, .right) }
  else { for n in 1...(how == "double" ? 2 : 1) { mouse(.leftMouseDown, p, .left, Int64(n)); mouse(.leftMouseUp, p, .left, Int64(n)) } }
case "drag":
  let a = at(1), b = at(3); mouse(.mouseMoved, a); nap(60); mouse(.leftMouseDown, a)
  for i in 1...12 { let t = Double(i) / 12; mouse(.leftMouseDragged, CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)) }
  if args.count > 5 { nap(Int(args[5])!) }
  mouse(.leftMouseUp, b)
case "scroll":
  mouse(.mouseMoved, at(1)); nap(60)
  for _ in 0..<10 { let e = CGEvent(scrollWheelEvent2Source: src, units: .pixel, wheelCount: 1, wheel1: Int32(args[3])! / 10, wheel2: 0, wheel3: 0)!; e.post(tap: .cghidEventTap); nap(16) }
case "pinch":
  // A trackpad's magnify gesture, field by field: there is no public way to make one.
  let p = at(1), steps = 20, each = (Double(args[3])! - 1) / Double(steps); mouse(.mouseMoved, p); nap(100)
  func gesture(_ phase: Int64, _ m: Double) {
    let e = CGEvent(source: src)!; e.location = p
    e.setIntegerValueField(CGEventField(rawValue: 55)!, value: 29); e.setIntegerValueField(CGEventField(rawValue: 110)!, value: 8)
    e.setIntegerValueField(CGEventField(rawValue: 132)!, value: phase); e.setDoubleValueField(CGEventField(rawValue: 113)!, value: m)
    e.post(tap: .cghidEventTap); nap(16)
  }
  gesture(1, 0); for _ in 0..<steps { gesture(2, each) }; gesture(4, 0)
case "win": for w in windows() { print(str(w, "AXTitle"), str(w, "AXSubrole"), frame(w)) }
case "place":
  guard let w = windows().first else { fail("no window") }
  var p = CGPoint(x: Double(args[1])!, y: Double(args[2])!), s = CGSize(width: Double(args[3])!, height: Double(args[4])!)
  AXUIElementSetAttributeValue(w, "AXPosition" as CFString, AXValueCreate(.cgPoint, &p)!); AXUIElementSetAttributeValue(w, "AXSize" as CFString, AXValueCreate(.cgSize, &s)!)
case "text":
  for w in windows() { let o = frame(w).origin; walk(w, 0) { e, d in
    let t = [str(e, "AXTitle"), str(e, "AXDescription"), str(e, "AXValue")].filter { !$0.isEmpty }.joined(separator: " | "); if t.isEmpty { return }
    let r = frame(e); print("\(str(e, "AXRole").dropFirst(2)) [\(Int(r.midX - o.x)),\(Int(r.midY - o.y))] \(t.prefix(160))") } }
case "press":
  var done = false
  for w in windows() { walk(w, 0) { e, _ in if done { return }; let r = str(e, "AXRole")
    if r == "AXButton" || r == "AXPopUpButton" || r == "AXMenuButton", str(e, "AXTitle") == args[1] || str(e, "AXDescription") == args[1] { done = AXUIElementPerformAction(e, "AXPress" as CFString) == .success } } }
  if !done { fail("no button \(args[1])") }
case "tap":
  var at: CGPoint?
  for w in windows() { walk(w, 0) { e, _ in if at == nil, ["AXButton", "AXDisclosureTriangle", "AXTextField", "AXTextArea"].contains(str(e, "AXRole")), str(e, "AXTitle") == args[1] || str(e, "AXDescription") == args[1] { let f = frame(e); at = CGPoint(x: f.midX, y: f.midY) } } }
  guard let p = at else { fail("no button \(args[1])") }
  mouse(.mouseMoved, p); nap(60); mouse(.leftMouseDown, p); mouse(.leftMouseUp, p)
case "refuse":
  // The system's own question about the app, which belongs to no window of the app's.
  var pids = Set<pid_t>(), done = false
  for w in (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? [] { if let p = w[kCGWindowOwnerPID as String] as? pid_t { pids.insert(p) } }
  for p in pids where !done { let a = AXUIElementCreateApplication(p)
    for w in (attr(a, "AXWindows") as? [AXUIElement]) ?? [] { walk(w, 0) { e, _ in if done { return }
      let t = str(e, "AXTitle"); if t.contains("devices") || str(e, "AXValue").contains("printers") { print("asked: \(t)\(str(e, "AXValue"))") }
      if str(e, "AXRole") == "AXButton", t == "Don’t Allow" || t == "Don't Allow" { done = AXUIElementPerformAction(e, "AXPress" as CFString) == .success } } } }
  print(done ? "refused" : "nothing was asked")
case "menu": let r = AXUIElementPerformAction(menuItem(Array(args.dropFirst())), "AXPress" as CFString); if r != .success { fail("menu: \(r.rawValue)") }
case "menus":
  func show(_ e: AXUIElement, _ d: Int) { for m in kids(e) { if str(m, "AXRole") == "AXMenu" { show(m, d); continue }
    let mark = str(m, "AXMenuItemMarkChar"), key = str(m, "AXMenuItemCmdChar"), mods = str(m, "AXMenuItemCmdModifiers"); print(String(repeating: "  ", count: d) + (mark.isEmpty ? "" : "\(mark) ") + str(m, "AXTitle") + (key.isEmpty ? "" : "  [\(key) \(mods)]") + (str(m, "AXEnabled") == "0" ? "  (off)" : "")); show(m, d + 1) } }
  show(args.count > 1 ? menuItem([args[1]]) : (attr(axApp(), "AXMenuBar") as! AXUIElement), 0)
default: fail("what is \(cmd)?")
}
