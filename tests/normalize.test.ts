import { describe, expect, it } from "vitest";
import { normalize, queryTerms } from "../src/domain/normalize.js";

describe("normalize", () => {
  it("folds width, katakana, and case into one searchable form", () => {
    expect(normalize("ＡＢＣ")).toBe("abc");
    expect(normalize("アイウ")).toBe("あいう");
    expect(normalize("ｱｲｳ")).toBe("あいう");
    expect(normalize("カタカナ")).toBe("かたかな");
    expect(normalize("Hello 世界")).toBe("hello 世界");
    expect(normalize("  見積　書  ")).toBe("  見積 書  ");
  });

  it("splits a query into unique normalized terms", () => {
    expect(queryTerms("  見積   見積  ABC  ")).toEqual(["見積", "abc"]);
    expect(queryTerms("アイウ あいう")).toEqual(["あいう"]);
  });
});
