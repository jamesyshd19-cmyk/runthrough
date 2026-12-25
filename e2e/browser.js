// Each test file gets its own headless browser. Each case gets a fresh origin.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { serve } from "../scripts/serve.mjs";

const env = process.env;
const executable = [
  env.CHROME_PATH,
  ...["Google Chrome", "Chromium", "Microsoft Edge"].map(name =>
    `/Applications/${name}.app/Contents/MacOS/${name}`),
  ...[env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean)
    .flatMap(dir => ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"]
      .map(path => join(dir, path))),
  ...env.PATH.split(delimiter).filter(Boolean).flatMap(dir =>
    ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"].map(name => join(dir, name))),
].find(path => path && existsSync(path));

// These limits are long because a busy computer is slow. A test that passes does not wait for them.
const PATIENCE = 20_000;

export async function until(check, message, timeout = PATIENCE) {
  const end = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await delay(25);
  } while (Date.now() < end);
  assert.fail(message);
}

let browser, profile, endpoint, browserSend;
before(async () => {
  if (!executable) {
    assert.ok(!env.CI, "CI needs Chrome, Chromium or Edge.");
    return;
  }
  profile = await mkdtemp(join(tmpdir(), "runthrough-"));
  browser = spawn(executable, [
    "--headless", "--no-first-run", "--disable-background-networking",
    "--use-mock-keychain", "--password-store=basic", // Never a question about the passwords of the person.
    "--enable-unsafe-swiftshader", // A computer without a graphics card, such as the one of GitHub, draws the 3D part too.
    "--hide-scrollbars", // On Linux they take space from the page. On a phone they do not.
    "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
    "--remote-debugging-port=0", "--no-startup-window", "--keep-alive-for-test",
    `--user-data-dir=${profile}`,
  ], { stdio: "ignore" });
  await once(browser, "spawn");
  const [port, path] = await until(async () => {
    const text = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
    return text.split("\n").length > 1 && text.split("\n");
  }, "Browser did not start. Check CHROME_PATH.");
  endpoint = "http://127.0.0.1:" + port;
  browserSend = await connect(`ws://127.0.0.1:${port}${path}`, () => {});
});

after(async () => {
  if (browser?.pid && browser.exitCode === null && !browser.signalCode) {
    const exited = once(browser, "exit");
    browser.kill();
    await exited;
  }
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 4 });
});

// DevTools replies carry the command id. Events arrive between replies.
async function connect(address, event) {
  const socket = new WebSocket(address);
  await once(socket, "open");
  let id = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const reply = JSON.parse(data);
    if (!reply.id) return event(reply.method, reply.params);
    pending.get(reply.id)?.(reply);
    pending.delete(reply.id);
  };
  return function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Timed out: " + method)), PATIENCE);
      pending.set(++id, reply => {
        clearTimeout(timer);
        if (reply.error) reject(Error(method + ": " + reply.error.message));
        else resolve(reply.result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  };
}

/** The website has no marble run on a computer without a graphics card. Here it must have one, because such computers test it. */
const drawAnyway = () => {
  const { getContext } = HTMLCanvasElement.prototype, { getParameter } = WebGL2RenderingContext.prototype, NAME = 0x9246;
  HTMLCanvasElement.prototype.getContext = function (kind, options) { return getContext.call(this, kind, options && { ...options, failIfMajorPerformanceCaveat: false }); };
  WebGL2RenderingContext.prototype.getParameter = function (what) { return what === NAME ? "A graphics card" : getParameter.call(this, what); };
};

async function open(t, url, errors, init, address) {
  const directory = await mkdtemp(join(profile, "downloads-"));
  const target = await (await fetch(endpoint + "/json/new?about:blank", { method: "PUT" })).json();
  t.after(async () => {
    await fetch(endpoint + "/json/close/" + target.id);
  });
  let loaded = false;
  let loads = 0;
  const send = await connect(target.webSocketDebuggerUrl, (method, data) => {
    if (method === "Page.loadEventFired") loaded = true;
    if (method === "Runtime.exceptionThrown") errors.push(data.exceptionDetails.exception?.description ?? data.exceptionDetails.text);
    if (method === "Runtime.consoleAPICalled" && data.type === "error") errors.push(data.args.map(arg => arg.value));
    if (method === "Log.entryAdded" && data.entry.level === "error") errors.push(data.entry.text);
    if (method === "Network.requestWillBeSent" && !/^(data|blob):/.test(data.request.url)
        && !data.request.url.replace("//localhost:", "//127.0.0.1:").startsWith(url)) errors.push("Outside request: " + data.request.url);
    if (method === "Page.javascriptDialogOpening") {
      send("Page.handleJavaScriptDialog", { accept: true }).catch(error => errors.push(error.message));
    }
  });
  for (const domain of ["Runtime", "Log", "Network", "Page"]) await send(domain + ".enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${drawAnyway})()` });
  if (init) await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${init})()` });

  async function evaluate(expression) {
    const reply = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? expression);
    return reply.result.value;
  }
  // The app opens on Build, and most tests are about the demo. After the first call, the number makes
  // a real reload: to go to the same address with only another "#" does not load the page again.
  async function go(address = `${url}${loads++ ? `?${loads}` : ""}#demo`) {
    loaded = false;
    const { errorText } = await send("Page.navigate", { url: address });
    assert.ifError(errorText);
    await until(() => loaded, "Page did not load");
  }
  async function key(key) {
    const code = key === " " ? "Space" : key.length === 1 ? "Key" + key.toUpperCase() : key;
    const windowsVirtualKeyCode = { Enter: 13, Escape: 27, " ": 32, ArrowRight: 39, ArrowLeft: 37 }[key];
    for (const type of ["keyDown", "keyUp"]) {
      await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode,
        text: type === "keyDown" && key === "Enter" ? "\r" : "" });
    }
  }
  await go(address);
  // A setting for the whole browser. The one for a page can arrive too late, and then the file goes to the real downloads folder.
  const saveDownloadsHere = () => browserSend("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: directory });
  return { url, directory, saveDownloadsHere, send, evaluate, go, key };
}

/** `start` can start another server. The normal one looks at a folder without Git, so a test never asks GitHub. */
export function scenario(name, run, start = () => serve(0, profile)) {
  // In CI, a missing browser must fail. A skipped test looks like a test that passed.
  const skip = executable || env.CI ? false : "Install Chrome, Chromium or Edge, or set CHROME_PATH.";
  test(name, { skip, timeout: 90_000 }, async t => {
    const { server, url } = await start();
    const errors = [];
    t.after(() => {
      server.close();
      assert.deepEqual(errors, [], "Unexpected browser errors or requests: " + JSON.stringify(errors));
    });
    await run((init, address) => open(t, url, errors, init, address));
  });
}
