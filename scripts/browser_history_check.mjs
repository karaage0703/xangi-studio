// Run after npm run build. Uses a temporary Studio store and a local browser.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "../server/http.mjs";
import { ReviewStore } from "../server/store.mjs";

const temp = await mkdtemp(join(tmpdir(), "studio-history-"));
const output = resolve(process.env.HISTORY_ARTIFACTS || "artifacts/history");
const store = await new ReviewStore(
  join(temp, "workspace"),
  join(temp, "state"),
).init();
const token = "local-history-test";
const server = createServer({ store, token, distDir: resolve("dist") });
const listening = once(server, "listening");
server.listen(0, "127.0.0.1");
await listening;
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  await mkdir(output, { recursive: true });
  const review = await store.create({
    file: "draft.md",
    before: "",
    content: "第1稿の本文\n",
  });
  await store.save(review.id, "第2稿の本文\n");
  await store.save(review.id, "第3稿の本文\n");

  browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE || "/snap/bin/chromium",
    args: ["--no-sandbox"],
  });
  for (const width of [1440, 375, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 820 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origin}/review/${review.id}?mode=diff#key=${token}`);
    await page.getByText("比較元（空）", { exact: true }).waitFor();
    await page.getByRole("tab", { name: "編集" }).click();
    const editor = page.getByLabel("ファイルを編集", { exact: true });
    await editor.fill("未反映の下書き");
    await page.getByText("下書き · 保存済み", { exact: true }).waitFor();
    await page.getByRole("button", { name: "保存履歴" }).click();
    const dialog = page.getByRole("dialog", { name: "保存履歴" });
    const saved = dialog
      .getByRole("listitem")
      .filter({ hasText: "保存前の内容" });
    const comparison = saved.nth(1).getByRole("button", { name: "現在と比較" });
    await page.screenshot({ path: join(output, `history-${width}.png`) });
    await comparison.click();
    const diff = dialog.locator(".code-pane");
    await diff.getByText("第1稿の本文", { exact: true }).waitFor();
    await diff.getByText("第3稿の本文", { exact: true }).waitFor();
    assert.equal(
      await diff.getByText("第2稿の本文", { exact: true }).count(),
      0,
    );
    assert.equal(await diff.locator('[contenteditable="true"]').count(), 0);
    const layout = await page.evaluate(() => {
      const panel = document.querySelector(".modal");
      return {
        right: panel.getBoundingClientRect().right,
        viewport: innerWidth,
        scrollWidth: panel.scrollWidth,
        clientWidth: panel.clientWidth,
      };
    });
    await page.screenshot({ path: join(output, `comparison-${width}.png`) });
    assert.ok(layout.right <= layout.viewport, JSON.stringify(layout));
    assert.ok(layout.scrollWidth <= layout.clientWidth, JSON.stringify(layout));
    await dialog.getByRole("button", { name: "履歴一覧に戻る" }).click();
    assert.equal(
      await comparison.evaluate((el) => el === document.activeElement),
      true,
    );
    await saved.first().getByRole("button", { name: "現在と比較" }).click();
    await diff.getByText("第2稿の本文", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "閉じる" }).click();
    assert.match(await editor.innerText(), /未反映の下書き/);
    if (width === 1440) {
      await page.getByRole("button", { name: "保存履歴" }).click();
      await saved
        .nth(1)
        .getByRole("button", { name: "編集欄に読み込む" })
        .click();
      await editor.getByText("第1稿の本文", { exact: true }).waitFor();
      console.log("history restore loads the selected version into the editor");
    }
    const current = await store.get(review.id);
    assert.equal(current.content, "第3稿の本文\n");
    assert.equal(current.before, "");
    assert.equal(current.history.length, 3);
    assert.deepEqual(errors, []);
    console.log(
      `${width}px: history comparison, back and untouched file/draft`,
    );
    await page.close();
  }
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
  await rm(temp, { recursive: true, force: true });
}
