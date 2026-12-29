import { expect } from '@playwright/test'

// Exercise Chromium's actual autofill paint without reading a saved password.
// The browser still reports its blue backgroundColor, so compare rendered pixels.
export async function expectAutofillSurface(page, selector) {
  const field = page.locator(selector)
  await field.scrollIntoViewIfNeeded()
  await field.blur()
  const ink = await field.evaluate(el => getComputedStyle(el).webkitTextFillColor)
  const { x, y, width, height } = await field.boundingBox()
  // The fixtures are short enough to leave the middle of the field blank.
  const clip = { x: Math.round(x + width / 2), y: Math.round(y + height / 2), width: 4, height: 4 }
  const sample = () => page.screenshot({ clip, caret: 'hide', animations: 'disabled' })
  const normal = await sample()

  const session = await page.context().newCDPSession(page)
  try {
    await session.send('DOM.enable')
    await session.send('CSS.enable')
    const { root } = await session.send('DOM.getDocument')
    const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector })
    await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['autofill'] })
    expect(await field.evaluate(el => el.matches(':autofill'))).toBe(true)
    await expect(field).toHaveCSS('-webkit-text-fill-color', ink)
    expect(await sample()).toEqual(normal)
  } finally {
    await session.detach()
  }
}
