// Build first. All xangi work is simulated; no external AI or production state is used.
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { ReviewStore } from "../server/store.mjs";
import { DraftStore } from "../server/drafts.mjs";
import { ArtifactRequests } from "../server/artifact-requests.mjs";
import { createServer } from "../server/http.mjs";

const output = resolve(process.env.REQUEST_ARTIFACTS || "artifacts/requests");
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "studio-request-browser-"));
const store = await new ReviewStore(
  join(root, "files"),
  join(root, "state"),
).init();
const item = await store.create({
  file: "draft.md",
  title: "説明用の原稿",
  content: "# 原稿\n\n保存済みの本文です。",
});
const reference = await store.create({
  file: "reference.md",
  title: "取り込んだ原本",
  content: "# 閲覧専用の原本",
  readOnly: true,
});
const originals = new Map();
for (const width of [1440, 390]) {
  const content = [
    "# 第一章",
    ...Array.from(
      { length: 90 },
      (_, index) => `段落 ${index + 1}\n夕暮れの川を眺めていた。`,
    ),
    "水の流れを眺める。",
    "川沿いの道を歩いた。",
    ...Array.from({ length: 12 }, (_, index) => `続きの段落 ${index + 1}`),
  ].join("\n\n");
  originals.set(
    width,
    await store.create({
      file: `chapter-${width}.md`,
      title: "書籍の原稿",
      content,
    }),
  );
}
const calls = [],
  runs = new Map();
const options = {
  projects: [{ id: "p", name: "文章プロジェクト" }],
  agents: [{ id: "writer", name: "文章担当" }],
};
let offline = false;
let requests = await new ArtifactRequests(store, {
  options: async () => {
    if (offline) throw new Error("接続を確認してください");
    return options;
  },
  start: async (task, target) => {
    const id = String(calls.length + 1);
    calls.push({ task, target });
    const run = { id, appSessionId: `conversation-${id}`, status: "running" };
    runs.set(id, run);
    return run;
  },
  read: async (id) => runs.get(id),
}).init();
const service = createServer({
  store,
  artifactRequests: requests,
  reviewJobs: { list: () => [] },
  token: "test",
  distDir: resolve("dist"),
});
const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, "http://localhost");
  if (
    parsed.pathname === "/api/projects" ||
    parsed.pathname === "/api/agents"
  ) {
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify(options));
  }
  if (parsed.pathname === "/api/workspaces") {
    res.setHeader("Content-Type", "application/json");
    return res.end('{"workspaces":[]}');
  }
  if (parsed.pathname.startsWith("/chat/"))
    return res.end("xangi conversation fixture");
  if (parsed.pathname.endsWith("/ui")) {
    const html = await readFile("dist/index.html", "utf8");
    res.setHeader("Content-Type", "text/html");
    return res.end(html.replace("<head>", '<head><base href="./service/">'));
  }
  req.url = req.url.replace("/api/extensions/xangi-studio/service", "");
  req.headers.authorization = "Bearer test";
  service.emit("request", req, res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const ui = base + "/api/extensions/xangi-studio/ui";
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_EXECUTABLE || "/snap/bin/chromium",
  args: ["--no-sandbox"],
});
let currentPage;
const errors = [];
const checks = [];
async function until(fn) {
  for (let i = 0; i < 80; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail("timed out waiting for expected UI state");
}
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
    });
    const page = await context.newPage();
    currentPage = page;
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(ui + `?review=${item.id}&mode=preview`);
    const panel = page.getByRole("region", { name: "xangiへの依頼" });
    await panel.getByText("xangiへ依頼", { exact: true }).first().click();
    await panel
      .getByLabel("依頼先", { exact: true })
      .selectOption("agent:writer");
    const input = panel.getByLabel("依頼内容（必須）", { exact: true });
    const button = panel.getByRole("button", {
      name: "xangiへ依頼",
      exact: true,
    });
    assert.equal(await button.isDisabled(), true);
    await input.fill(`結論を先にして ${width}`);
    await until(async () => button.isEnabled());
    await button.click();
    await panel
      .getByRole("link", { name: "xangiの会話を開く" })
      .first()
      .waitFor();
    assert.equal(
      await panel.getByRole("button", { name: "xangiが作業中" }).isDisabled(),
      true,
    );
    const last = calls.length;
    assert.equal(calls[last - 1].target.agentId, "writer");
    assert.match(calls[last - 1].task, /保存済みの本文/);
    await page.screenshot({
      path: join(output, `running-${width}.png`),
      fullPage: true,
    });
    await page.reload();
    await panel
      .getByRole("link", { name: "xangiの会話を開く" })
      .first()
      .waitFor();
    assert.equal(calls.length, last);
    runs.set(String(last), {
      status: "succeeded",
      result:
        "# 修正しました\n\n結論を先にした原稿です。<script>window.bad=true</script>",
    });
    await requests.collect();
    const currentWork = panel.locator("li").filter({
      has: page.getByText(`結論を先にして ${width}`, { exact: true }),
    });
    await currentWork.getByText("完了", { exact: true }).waitFor();
    await currentWork.getByText("回答を読む", { exact: true }).click();
    await currentWork.getByRole("heading", { name: "修正しました" }).waitFor();
    assert.equal(await page.evaluate(() => window.bad), undefined);
    await page.screenshot({
      path: join(output, `result-${width}.png`),
      fullPage: true,
    });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    const popupPromise = page.waitForEvent("popup");
    await panel
      .getByRole("link", { name: "xangiの会話を開く" })
      .first()
      .click();
    const popup = await popupPromise;
    await popup.waitForLoadState();
    assert.match(popup.url(), /\/chat\/conversation-/);
    await popup.close();
    // The retained manual editor is supplementary; requests cannot ignore pending drafts.
    await page.getByRole("tab", { name: "編集", exact: true }).click();
    await page
      .getByRole("textbox", { name: "ファイルを編集", exact: true })
      .fill(`未反映の下書き ${width}`);
    await panel.locator("summary").first().click();
    await input.fill("下書きを無視して依頼しない");
    assert.equal(await button.isDisabled(), true);
    await panel
      .getByText("未反映の下書きがあります。保存してから依頼してください。", {
        exact: true,
      })
      .waitFor();
    const bar = page.getByLabel("下書きの保存状態", { exact: true });
    await until(async () => (await bar.innerText()).includes("保存済み"));
    await page.reload();
    await page
      .getByRole("textbox", { name: "ファイルを編集", exact: true })
      .waitFor();
    assert.match(
      await page
        .getByRole("textbox", { name: "ファイルを編集", exact: true })
        .innerText(),
      /未反映の下書き/,
    );
    if (width === 390)
      await page
        .getByRole("button", { name: "サイドバーを開く", exact: true })
        .first()
        .click();
    const list = page.getByRole("navigation", {
      name: "成果物一覧",
      exact: true,
    });
    if (!(await list.isVisible()))
      await page
        .getByRole("button", { name: "サイドバーを開く", exact: true })
        .first()
        .click();
    await list.getByRole("link", { name: /取り込んだ原本/ }).click();
    await page.getByRole("region", { name: "xangiへの依頼" }).waitFor();
    await page.waitForURL(
      (url) => url.searchParams.get("review") === reference.id,
    );
    await page
      .locator(".file-header")
      .getByText("reference.md", { exact: true })
      .waitFor();
    assert.equal(
      await page.getByRole("tab", { name: "編集", exact: true }).count(),
      0,
    );
    checks.push({
      width,
      request: "passed",
      reload: "passed",
      answer: "passed",
      conversation: "passed",
      draftGuard: "passed",
      navigation: "passed",
    });
    await context.close();
    const drafts = new DraftStore(store.stateDir);
    const pendingDraft = await drafts.read("review", item.id);
    if (pendingDraft)
      await drafts.remove("review", item.id, pendingDraft.version);
  }
  for (const [width, manuscript] of originals) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    currentPage = page;
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(ui + `?review=${manuscript.id}&mode=preview`);
    await page.getByRole("tab", { name: "付箋", exact: true }).click();
    const aiReview = page.getByRole("button", { name: "AIレビューを依頼" });
    await until(() => aiReview.isEnabled());
    await aiReview.click();
    await until(async () => calls.at(-1).task.includes('"findings"'));
    runs.set(String(calls.length), {
      status: "succeeded",
      result: JSON.stringify({
        findings: [
          {
            quote: "川沿いの道を歩いた。",
            comment: "歩いた季節があると情景が浮かびます。",
          },
          { quote: "原稿にない文", comment: "曖昧な位置を表示しない。" },
        ],
      }),
    });
    await requests.collect();
    const aiCard = page
      .locator(".manuscript-note")
      .filter({ hasText: "季節があると" });
    await aiCard.getByRole("button", { name: "本文へ" }).click();
    await page
      .locator(".manuscript-mark.selected")
      .filter({ hasText: "川沿いの道" })
      .waitFor();
    await page.getByText("位置を特定できません", { exact: true }).waitFor();
    const passage = page
      .locator(".manuscript-source .cm-line")
      .getByText("水の流れを眺める。", { exact: true });
    const assertBesidePassage = async (card) => {
      let text, note;
      try {
        await until(async () => {
          text = await passage.boundingBox();
          note = await card.boundingBox();
          return (
            text &&
            note &&
            note.x >= text.x + text.width - 1 &&
            note.y >= text.y - 1 &&
            note.y < text.y + text.height
          );
        });
      } catch {
        assert.fail(
          `At ${width}px, note should be beside passage: ${JSON.stringify({ text, note })}`,
        );
      }
    };
    await passage.click({ position: { x: 30, y: 10 } });
    await page.keyboard.press("Home");
    for (const _ of "水の流れを眺める。")
      await page.keyboard.press("Shift+ArrowRight");
    const addNote = page.getByRole("button", { name: "選択範囲に付箋" });
    await assertBesidePassage(addNote);
    const form = page.locator("form.manuscript-note");
    const openNote = async () => {
      const top = await addNote.evaluate((button) => button.offsetTop);
      await addNote.click();
      // Check before polling or a tab change can repair a misplaced form.
      assert.equal(await form.evaluate((element) => element.offsetTop), top);
    };
    await openNote();
    await assertBesidePassage(page.locator("form.manuscript-note"));
    await page.screenshot({ path: join(output, `compose-${width}.png`) });
    await page
      .getByRole("textbox", { name: "コメント", exact: true })
      .fill("音の描写を加えてください。");
    await page.getByRole("button", { name: "付箋を保存" }).click();
    const userCard = page
      .locator(".manuscript-note")
      .filter({ hasText: "音の描写を加えてください。" });
    await userCard.waitFor();
    await assertBesidePassage(userCard);
    const nextLine = page.locator(".manuscript-source .cm-line").filter({
      hasText: /^続きの段落 1$/,
    });
    await nextLine.click({ position: { x: 20, y: 10 } });
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+End");
    await until(async () => addNote.evaluate((button) => !!button.style.top));
    await openNote();
    await form.getByRole("button", { name: "取り消す" }).click();
    await openNote();
    await form.locator("textarea").fill("二枚目のコメント");
    await form.getByRole("button", { name: "付箋を保存" }).click();
    const secondCard = page.locator("article.manuscript-note").filter({
      hasText: "二枚目のコメント",
    });
    await secondCard.waitFor();
    await secondCard.getByRole("button", { name: "付箋を削除" }).click();
    await secondCard.waitFor({ state: "detached" });
    await userCard.getByRole("button", { name: "本文へ" }).click();
    await assertBesidePassage(userCard);
    const initialTop = (await userCard.boundingBox()).y;
    await userCard.hover();
    await page.mouse.wheel(0, 160);
    await until(
      async () =>
        Math.abs((await userCard.boundingBox()).y - initialTop + 160) < 2,
    );
    await assertBesidePassage(userCard);
    await page.reload();
    await userCard.getByRole("button", { name: "本文へ" }).click();
    await page
      .locator(".manuscript-mark.selected")
      .filter({ hasText: "水の流れを眺める。" })
      .waitFor();
    await page
      .locator(".manuscript-mark")
      .filter({ hasText: "川沿いの道" })
      .click();
    await aiCard.and(page.locator('[data-selected="true"]')).waitFor();
    const revise = userCard.getByRole("button", { name: "AIに修正案を依頼" });
    await until(() => revise.isEnabled());
    await revise.click();
    await until(async () => calls.at(-1).task.includes('"replacement"'));
    assert.match(calls.at(-1).task, /音の描写を加えてください。/);
    runs.set(String(calls.length), {
      status: "succeeded",
      result: JSON.stringify({
        replacement: "せせらぎに耳を澄ませながら水の流れを眺める。",
      }),
    });
    await requests.collect();
    const apply = userCard.getByRole("button", {
      name: "修正案を下書きに反映",
    });
    await apply.waitFor();
    assert.equal((await store.get(manuscript.id)).content, manuscript.content);
    await page.screenshot({
      path: join(output, `manuscript-${width}.png`),
    });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await apply.click();
    await page
      .getByRole("textbox", { name: "ファイルを編集", exact: true })
      .waitFor();
    assert.equal((await store.get(manuscript.id)).content, manuscript.content);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    const revised = manuscript.content.replace(
      "水の流れを眺める。",
      "せせらぎに耳を澄ませながら水の流れを眺める。",
    );
    await until(
      async () => (await store.get(manuscript.id)).content === revised,
    );
    await page.getByRole("tab", { name: "付箋", exact: true }).click();
    await userCard.getByText("位置を特定できません", { exact: true }).waitFor();
    await userCard.getByRole("button", { name: "付箋を削除" }).click();
    await until(
      async () => (await store.get(manuscript.id)).manuscriptNotes.length === 0,
    );
    await page.close();
    checks.push({
      width,
      manuscriptNotes: "passed",
      anchoredNoteAndSharedScroll: true,
      revisionOnlySavedOnAction: true,
    });
  }
  assert.equal((await store.get(item.id)).content, item.content);
  assert.deepEqual(errors, []);
  const record = {
    checks,
    calls: calls.length,
    pageErrors: errors,
    originalUnchanged: true,
  };
  await writeFile(
    join(output, "results.json"),
    JSON.stringify(record, null, 2),
  );
  console.log(JSON.stringify(record));
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({
      path: join(output, "failure.png"),
      fullPage: true,
    });
    await writeFile(join(output, "failure.html"), await currentPage.content());
  }
  throw error;
} finally {
  await browser.close();
  requests.stop();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await rm(root, { recursive: true, force: true });
}
