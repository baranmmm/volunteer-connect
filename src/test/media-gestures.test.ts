import { describe, expect, it } from "vitest";
import { classifyGesture } from "@/lib/media-gestures";

describe("photo viewer gestures", () => {
  it("a short, still press with one finger is a tap", () => {
    expect(classifyGesture({ dx: 0, dy: 0, ms: 80, pointers: 1 })).toBe("tap");
    expect(classifyGesture({ dx: 6, dy: -8, ms: 300, pointers: 1 })).toBe("tap");
  });

  it("a long press or a small drag is nothing", () => {
    expect(classifyGesture({ dx: 0, dy: 0, ms: 700, pointers: 1 })).toBeNull();
    expect(classifyGesture({ dx: 25, dy: 0, ms: 120, pointers: 1 })).toBeNull();
  });

  it("two or more fingers (pinch) are never a tap or a swipe", () => {
    expect(classifyGesture({ dx: 0, dy: 0, ms: 80, pointers: 2 })).toBeNull();
    expect(classifyGesture({ dx: -120, dy: 0, ms: 200, pointers: 2 })).toBeNull();
  });

  it("a swipe is the main direction of at least 50 px", () => {
    expect(classifyGesture({ dx: -80, dy: 10, ms: 150, pointers: 1 })).toBe("left");
    expect(classifyGesture({ dx: 80, dy: -20, ms: 900, pointers: 1 })).toBe("right");
    expect(classifyGesture({ dx: 10, dy: 90, ms: 150, pointers: 1 })).toBe("down");
    expect(classifyGesture({ dx: 0, dy: -60, ms: 150, pointers: 1 })).toBe("up");
  });
});
