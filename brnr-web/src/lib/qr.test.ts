import { describe, expect, it } from "vitest";
import { encodeQr, qrPath } from "./qr";

const LINK = "https://brnr.ashwinsathian.com/c#4vm6kbk6hk55.24h";
const hexRows = (m: boolean[][]) => m.map((r) => BigInt("0b" + r.map((d) => (d ? 1 : 0)).join("")).toString(16));

// Reference grids from node-qrcode 1.5.4 (byte mode, level M, forced mask), checked to decode
// with jsQR. Generated once in a scratch directory; neither library is a dependency.
const REF_MASK_0 = ["1fc36267f","105fbbe41","17402125d","17448a15d","17548075d","1048ccb41","1fd55557f","ed9f00","1544fb912","1a36114e1","11fd88965","a36008d1","dca00cc9","1be22cc1","4d44ca7","12a52ac72","115358ac8","1fa0199e3","8e8d5d05","c0d9d971","12cb77f49","a28b7543","1159b7543","fb21dac0","126a7bbf1","10c1f1b","1fc018357","104192911","1758639fa","1744eab15","17540599d","10466ef1a","1fdb9bb1b"];
const REF_MASK_5 = ["1fc9c8c7f","105415541","175c50e5d","175b75e5d","1748f1b5d","104362041","1fd55557f","1577400","10588a5ce","589eeb1e","16e1f9514","109dae37f","760aa663","1b158c76f","751350d6","d1ad538d","164f296b9","50bb724d","2427f7af","16a6332df","15d706338","159748abc","1645c6932","1519b316e","18c0d11fb","1b6f515","1fcc69f56","104e6d71e","1744125fb","174f440bb","174eaf337","104dc04b4","1fd7ea76a"];

describe("encodeQr", () => {
  it("matches the reference grid for a share link with a forced mask", () => {
    expect(hexRows(encodeQr(LINK, 0))).toEqual(REF_MASK_0);
    expect(hexRows(encodeQr(LINK, 5))).toEqual(REF_MASK_5);
  });

  it("picks the lowest-penalty mask (5 for the share link)", () => {
    expect(hexRows(encodeQr(LINK))).toEqual(REF_MASK_5);
  });

  it("grows the version with the text and refuses what no version holds", () => {
    expect(encodeQr("a")).toHaveLength(21); // version 1
    expect(encodeQr(LINK)).toHaveLength(33); // version 4
    expect(encodeQr("x".repeat(120))).toHaveLength(45); // version 7: version bits drawn
    expect(() => encodeQr("x".repeat(2400))).toThrow(RangeError);
  });

  it("draws one path of unit squares inside a 4-module quiet zone", () => {
    const m = encodeQr("a");
    const d = qrPath(m);
    expect(d.startsWith("M4 4h1v1h-1z")).toBe(true); // the finder's top-left module
    expect(d.match(/M/g)).toHaveLength(m.flat().filter(Boolean).length);
  });
});
