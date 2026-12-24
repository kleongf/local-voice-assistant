/** A press at least this long is a hold; anything shorter is a click. */
export const HOLD_MS = 300;

export type PressAction = "start" | "stop" | null;

/**
 * Lets one button work both ways: click to start and click to stop, or hold
 * and release. Recording starts on the way down, before we know which it is.
 */
export class PressToTalk {
  private state: "idle" | "held" | "latched" = "idle";
  private pressedAt = 0;

  press(now: number): PressAction {
    if (this.state === "idle") {
      this.state = "held";
      this.pressedAt = now;
      return "start";
    }
    if (this.state === "latched") {
      this.state = "idle";
      return "stop";
    }
    return null;
  }

  release(now: number): PressAction {
    if (this.state !== "held") return null;
    if (now - this.pressedAt >= HOLD_MS) {
      this.state = "idle";
      return "stop";
    }
    this.state = "latched";
    return null;
  }

  /** The button can no longer tell us about the release. */
  interrupt(): PressAction {
    if (this.state !== "held") return null;
    this.state = "idle";
    return "stop";
  }

  reset(): void {
    this.state = "idle";
  }
}
