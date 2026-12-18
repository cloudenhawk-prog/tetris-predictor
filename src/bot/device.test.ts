import { describe, expect, it } from "vitest";
import { parseBlueStacksConf, serialForInstance } from "@/bot/device";

const conf = [
  'bst.instance.Pie64_3.display_name="Wuwa"',
  'bst.instance.Pie64_3.status.adb_port="5585"',
  'bst.instance.Pie64_5.display_name="Wuwa test"',
  'bst.instance.Pie64_5.status.adb_port="5605"',
  'bst.instance.Pie64_5.fps="60"',
].join("\r\n");

describe("BlueStacks instances", () => {
  it("finds an instance's ADB serial by display name or id", () => {
    const instances = parseBlueStacksConf(conf);
    expect(serialForInstance(instances, "wuwa test")).toBe("127.0.0.1:5605");
    expect(serialForInstance(instances, "Pie64_3")).toBe("127.0.0.1:5585");
    expect(() => serialForInstance(instances, "Nope")).toThrow(/Instances: Wuwa \(Pie64_3, port 5585\)/);
  });
});
