import { afterEach, describe, expect, it, vi } from "vitest";
import { WriteControls } from "./write-controls";

describe("WriteControls", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("leaves its children alone outside the demo", () => {
    expect(WriteControls({ children: "x" })).toBe("x");
  });

  it("wraps them in a disabled fieldset in the demo", () => {
    vi.stubEnv("DEMO_MODE", "1");
    const element = WriteControls({ children: "x" }) as {
      type: string;
      props: Record<string, unknown>;
    };
    expect(element.type).toBe("fieldset");
    expect(element.props).toMatchObject({ disabled: true, children: "x" });
  });
});
