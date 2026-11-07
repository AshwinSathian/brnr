import { describe, expect, it } from "vitest";
import { chipWords } from "./chipWords";

describe("chipWords (ZUX-3), as [wide, narrow]", () => {
  it("on 1 h and 4 h chats, says when the next message burns, also on narrow screens", () => {
    expect(chipWords("1h", "Ends in 23 h 5 min", "Ends in 5 min")).toEqual(["Next burns in 5 min", "Next in 5 min"]);
    expect(chipWords("4h", "Ends in 20 h", "Ends in under a minute")).toEqual(["Next burns in under a minute", "Next in under a minute"]);
    expect(chipWords("1h", "Ends in 20 h", "Ending now")).toEqual(["Burning now", "Burning now"]);
  });
  it("with no message yet, says how long one lasts", () => {
    expect(chipWords("1h", "Ends in 23 h", null)).toEqual(["Messages burn after 1 hour", "1 h timer"]);
    expect(chipWords("4h", "Ends in 23 h", null)).toEqual(["Messages burn after 4 hours", "4 h timer"]);
  });
  it("on 24 h and session chats, counts down to the chat's end; narrow shows just the time", () => {
    expect(chipWords("24h", "Ends in 23 h 5 min", "Ends in 1 min")).toEqual(["Ends in 23 h 5 min", "23 h 5 min"]);
    expect(chipWords("session", "Ending now", null)).toEqual(["Ending now", "Ending now"]);
    expect(chipWords(null, null, null)).toEqual(["Ends", "Ends"]);
  });
});
