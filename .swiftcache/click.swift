import CoreGraphics
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
for w in list {
  let o = (w["kCGWindowOwnerName"] as? String) ?? ""
  if o == "DeepSeek Harness" {
    let b = w["kCGWindowBounds"] as! [String: Any]
    let x = b["X"] as! Double, y = b["Y"] as! Double
    let wd = b["Width"] as! Double, ht = b["Height"] as! Double
    print("bounds", x, y, wd, ht)
    let pt = CGPoint(x: x + wd * 0.678, y: y + ht * 0.136)
    print("click", pt)
    for t in [CGEventType.leftMouseDown, CGEventType.leftMouseUp] {
      let ev = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: pt, mouseButton: .left)
      ev?.post(tap: .cghidEventTap)
      usleep(80_000)
    }
  }
}
