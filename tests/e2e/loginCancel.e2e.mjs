/**
 * Browser test (against the Firebase EMULATORS): giving up on a social sign-in never leaves the login page stuck.
 * Run: node tests/e2e/loginCancel.e2e.mjs
 */
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
for (const [width, height] of [[360, 740], [1366, 800]]) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const google = page.getByRole('button', { name: /Google/ }).first();
  const enabled = () => google.isEnabled();
  const openPopup = async () => {
    const [popup] = await Promise.all([context.waitForEvent('page', { timeout: 30000 }), google.click()]);
    return popup;
  };
  try {
    await page.goto(APP, { waitUntil: 'domcontentloaded' });
    await google.waitFor({ timeout: 90000 });

    // Back on the page while the sign-in window has not answered.
    await openPopup();
    await page.waitForTimeout(500);
    check(!(await enabled()), `${width}: buttons wait while signing in`);
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(2500);
    check(await enabled(), `${width}: buttons free again after coming back`);

    // A second try opens a new window, and closing it leaves the page usable.
    const second = await openPopup();
    await second.close();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(2500);
    check(await enabled(), `${width}: free again after closing the window`);

    // "Back" from the provider's page restores the old page from memory.
    await openPopup();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await page.waitForTimeout(300);
    check(await enabled(), `${width}: free again after "back"`);
  } catch (error) {
    check(false, `${width}: ${error.message.split('\n')[0]}`);
  }
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
