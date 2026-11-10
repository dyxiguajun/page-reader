import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// Playwright's pages() excludes the native action bubble. Attach to the target
// created by openPopup instead of testing the same HTML in a browser tab.
export async function openToolbarPopup(controller) {
  const cdp = await controller.context().newCDPSession(controller);
  const before = new Set((await cdp.send('Target.getTargets')).targetInfos.map(target => target.targetId));
  await controller.evaluate(() => chrome.action.openPopup());
  let target;
  const deadline = Date.now() + 5000;
  while (!target && Date.now() < deadline) {
    target = (await cdp.send('Target.getTargets')).targetInfos.find(candidate =>
      !before.has(candidate.targetId) && candidate.type === 'page' && candidate.url === controller.url());
    if (!target) await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (!target) { await cdp.detach(); throw new Error('Chrome did not create an action popup target.'); }
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  let nextId = 0;
  const pending = new Map();
  cdp.on('Target.receivedMessageFromTarget', ({ sessionId: received, message }) => {
    if (received !== sessionId) return;
    const response = JSON.parse(message), command = pending.get(response.id);
    if (!command) return;
    pending.delete(response.id);
    clearTimeout(command.timeout);
    if (response.error) command.reject(new Error(response.error.message));
    else command.resolve(response.result);
  });
  async function send(method, params = {}) {
    const id = ++nextId;
    const result = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Popup CDP timed out: ${method}`)); }, 10000);
      pending.set(id, { resolve, reject, timeout });
    });
    await cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) });
    return result;
  }
  return {
    async evaluate(fn, arg) {
      const result = await send('Runtime.evaluate', { expression: `(${fn.toString()})(${JSON.stringify(arg)})`, returnByValue: true, awaitPromise: true, userGesture: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    },
    async setColorScheme(value) { await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }, { name: 'prefers-reduced-motion', value: 'reduce' }] }); },
    async screenshot(path) {
      const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: true });
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, Buffer.from(result.data, 'base64'));
    },
    async close() { await cdp.send('Target.closeTarget', { targetId: target.targetId }); await cdp.detach(); }
  };
}
