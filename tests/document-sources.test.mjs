import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  parseGoogleDocument,
  managedGoogleOptions,
  exportGoogleDocument,
  officeToPdf,
} from "../server/document-sources.mjs";
import { samplePdf } from "./helpers/pdf.mjs";
test("Google accepts only canonical Slides/Docs URLs and never fetches arbitrary URLs", () => {
  for (const kind of ["presentation", "document"])
    assert.equal(
      parseGoogleDocument(
        `https://docs.google.com/${kind}/d/file_123/edit?usp=sharing#slide=id.test`,
      ).id,
      "file_123",
    );
  for (const url of [
    "http://docs.google.com/document/d/id/edit",
    "https://evil.test/document/d/id/edit",
    "https://docs.google.com.evil.test/document/d/id/edit",
    "https://docs.google.com:444/document/d/id/edit",
    "https://user@docs.google.com/document/d/id/edit",
    "https://docs.google.com/spreadsheets/d/id/edit",
  ])
    assert.throws(() => parseGoogleDocument(url), { status: 400 });
});
test("Google exports both native formats with explicit account and PDF output", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "google-export-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const kind of ["presentation", "document"]) {
    const calls = [];
    const runner = async (cmd, args) => {
      calls.push(args);
      assert.ok(args.includes("--account"));
      assert.equal(args[1], "test@example.com");
      if (args.includes("get"))
        return {
          stdout: JSON.stringify({
            name: "Example",
            mimeType: `application/vnd.google-apps.${kind}`,
          }),
        };
      await writeFile(args[args.indexOf("--out") + 1], samplePdf());
      return { stdout: "" };
    };
    const result = await exportGoogleDocument(
      `https://docs.google.com/${kind}/d/file_123/edit`,
      dir,
      { account: "test@example.com", runner },
    );
    assert.equal(calls.length, 2);
    assert.equal(result.bytes.subarray(0, 5).toString(), "%PDF-");
    assert.equal(result.title, "Example");
    assert.ok(calls[1].includes("pdf"));
  }
  await assert.rejects(
    exportGoogleDocument("https://docs.google.com/document/d/id/edit", dir, {
      account: "",
    }),
    { status: 503 },
  );
  await assert.rejects(
    exportGoogleDocument("https://docs.google.com/document/d/id/edit", dir, {
      account: "a",
      runner: async () => {
        throw Object.assign(new Error("secret"), {
          stderr: "403 permission secret",
        });
      },
    }),
    (e) => e.status === 422 && !e.message.includes("secret"),
  );
  await assert.rejects(
    officeToPdf(dir, ".docx", Buffer.from("bad"), async () => {
      throw new Error("conversion failed");
    }),
    { status: 422 },
  );
});

test("Google automatically reuses Drive accounts and skips only inaccessible accounts", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "google-accounts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const visited = [];
  const runner = async (cmd, args) => {
    if (args.includes("auth"))
      return {
        stdout: JSON.stringify({
          accounts: [
            { email: "denied@example.com", services: ["drive"] },
            { email: "allowed@example.com", services: ["drive"] },
          ],
        }),
      };
    if (args.includes("get")) {
      visited.push(args[1]);
      if (args[1].startsWith("denied"))
        throw Object.assign(new Error("denied"), { stderr: "403 permission" });
      return {
        stdout: JSON.stringify({
          name: "Existing settings",
          mimeType: "application/vnd.google-apps.document",
        }),
      };
    }
    await writeFile(args[args.indexOf("--out") + 1], samplePdf());
    return { stdout: "" };
  };
  const result = await exportGoogleDocument(
    "https://docs.google.com/document/d/test/edit",
    dir,
    { runner },
  );
  assert.equal(result.title, "Existing settings");
  assert.deepEqual(visited, ["denied@example.com", "allowed@example.com"]);
});

test("Google editor URLs can refer to original Office files", async (t) => {
  for (const [kind, mime, fixture, extension] of [
    [
      "presentation",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "two-slides.pptx",
      ".pptx",
    ],
    [
      "document",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "two-pages.docx",
      ".docx",
    ],
    ["document", "application/msword", "two-pages.doc", ".doc"],
  ]) {
    const dir = await mkdtemp(join(tmpdir(), "google-office-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const original = await readFile(
      new URL(`./fixtures/${fixture}`, import.meta.url),
    );
    const runner = async (cmd, args) => {
      if (args.includes("get"))
        return {
          stdout: JSON.stringify({
            name: fixture,
            mimeType: mime,
            size: String(original.length),
          }),
        };
      assert.ok(!args.includes("--format"));
      await writeFile(args[args.indexOf("--out") + 1], original);
      return { stdout: "" };
    };
    const result = await exportGoogleDocument(
      `https://docs.google.com/${kind}/d/test/edit`,
      dir,
      { account: "test@example.com", runner },
    );
    assert.equal(result.bytes.subarray(0, 5).toString(), "%PDF-");
    assert.deepEqual(
      await readFile(join(dir, `original${extension}`)),
      original,
    );
  }
});

test("gws uses the selected launcher and account for native exports", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "studio-gws-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const kind of ["presentation", "document"]) {
    const calls = [];
    const runner = async (cmd, args) => {
      assert.equal(cmd, "gws-team");
      assert.deepEqual(args.slice(0, 4), [
        "--account",
        "user@example.com",
        "--",
        "drive",
      ]);
      assert.ok(args.includes("--fileId=-id"));
      calls.push(args[4]);
      if (args[4] === "get_file_metadata") {
        assert.ok(args.includes("--excludeContentSnippets"));
        return {
          stdout: JSON.stringify({
            title: "Sample",
            mimeType: "application/vnd.google-apps." + kind,
          }),
        };
      }
      assert.ok(args.includes("--exportMimeType=application/pdf"));
      await writeFile(args[args.indexOf("--destinationPath") + 1], samplePdf());
    };
    const result = await exportGoogleDocument(
      `https://docs.google.com/${kind}/d/-id/edit`,
      dir,
      { gws: "gws-team", account: "user@example.com", runner },
    );
    assert.equal(result.title, "Sample");
    assert.deepEqual(result.bytes, samplePdf());
    assert.deepEqual(calls, ["get_file_metadata", "download_file_content"]);
  }
});

test("gws never falls back to another account and separates configuration and access errors", async () => {
  const url = "https://docs.google.com/document/d/id/edit";
  for (const [error, pattern] of [
    [{ code: "ENOENT" }, /gws.*見つかりません/],
    [{ stderr: "auth_required: secret" }, /再認証/],
    [{ stderr: "permission_denied: secret" }, /権限/],
    [{ stderr: "policy_restricted: secret" }, /ポリシー/],
    [{ stderr: "argument_not_allowed: secret" }, /引数/],
  ]) {
    let count = 0;
    await assert.rejects(
      exportGoogleDocument(url, ".", {
        gws: "gws-team",
        account: "user@example.com",
        runner: async () => {
          count++;
          throw error;
        },
      }),
      (e) => pattern.test(e.message) && !e.message.includes("secret"),
    );
    assert.equal(count, 1);
  }
  await assert.rejects(
    exportGoogleDocument(url, ".", { gws: "gws-team", account: "" }),
    /XANGI_REVIEW_GOOGLE_ACCOUNT/,
  );
  await assert.rejects(
    exportGoogleDocument(url, ".", {
      gws: "gws-team",
      account: "user@example.com",
      runner: async () => ({
        stdout: JSON.stringify({
          mimeType: "application/vnd.google-apps.document",
          fileSize: "104857601",
        }),
      }),
    }),
    { status: 413 },
  );
});

test("managed Google settings stay local to the instance and reject partial configuration", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "studio-config-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "google.json");
  assert.deepEqual(await managedGoogleOptions(dir, {}), {});
  for (const raw of [
    "secret",
    '{"gws":"/bin/test"}',
    '{"gws":"relative","account":"secret"}',
  ]) {
    await writeFile(file, raw);
    await assert.rejects(
      managedGoogleOptions(dir, {}),
      (e) => e.status === 503 && !e.message.includes("secret"),
    );
  }
  const config = { gws: "/opt/gws-team", account: "test@example.com" };
  await writeFile(file, JSON.stringify(config));
  assert.deepEqual(await managedGoogleOptions(dir, {}), config);
  assert.deepEqual(
    await managedGoogleOptions(dir, { XANGI_REVIEW_GOG: "gog" }),
    {},
  );
  assert.deepEqual(
    await managedGoogleOptions(dir, { XANGI_REVIEW_GWS: "another" }),
    {},
  );
});
