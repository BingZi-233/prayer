import { describe, expect, it } from "vitest"
import { markdownToPlain } from "@/lib/channels/qqbot/format"

describe("markdownToPlain", () => {
  it("去加粗、标题、行内代码", () => {
    expect(markdownToPlain("## 标题\n分布在 **4 个分组**,用 `cc`")).toBe(
      "标题\n分布在 4 个分组,用 cc"
    )
  })

  it("表格转逐行,丢分隔行", () => {
    const md = "| 分组 | 倍率 |\n|---|---|\n| cc-sale | x0.8 |\n| cc | x2.5 |"
    expect(markdownToPlain(md)).toBe("分组 / 倍率\ncc-sale / x0.8\ncc / x2.5")
  })

  it("链接留文字与地址,列表统一短横线", () => {
    expect(markdownToPlain("* 见 [控制台](https://a.b/c)")).toBe(
      "- 见 控制台 https://a.b/c"
    )
  })

  it("围栏内容原样保留,去掉围栏", () => {
    expect(markdownToPlain("```bash\nexport A=**1**\n```")).toBe(
      "export A=**1**"
    )
  })

  it("普通短横线列表与乘号不误伤", () => {
    expect(markdownToPlain("- a\n- b\n2*3=6")).toBe("- a\n- b\n2*3=6")
  })
})
