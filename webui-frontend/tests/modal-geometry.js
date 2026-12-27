import { expect } from '@playwright/test'

// Measure the visible panel. The NSH dialog itself spans the entire viewport.
export async function expectCenteredPanel(page, panel, maxWidth) {
  await expect(panel).toBeVisible()
  const { width, height } = page.viewportSize()
  await expect.poll(async () => {
    const rect = await panel.boundingBox()
    if (!rect || rect.height > height - 23 || rect.width > width - 23) return Infinity
    return Math.max(Math.abs(rect.x + rect.width / 2 - width / 2),
      Math.abs(rect.y + rect.height / 2 - height / 2),
      maxWidth ? Math.abs(rect.width - Math.min(maxWidth, width - 24)) : 0)
  }).toBeLessThan(3)
}

export async function expectCentered(page, name = '操作确认', maxWidth = 380) {
  const modal = page.getByRole('dialog', { name, exact: true })
  await expectCenteredPanel(page, modal.locator(':scope > :last-child'), maxWidth)
  const backdrop = modal.locator(':scope > :first-child')
  const { width, height } = page.viewportSize()
  await expect.poll(async () => {
    const shade = await backdrop.boundingBox()
    if (!shade) return Infinity
    return Math.max(Math.abs(shade.x), Math.abs(shade.y), Math.abs(shade.width - width), Math.abs(shade.height - height))
  }).toBeLessThan(3)
}
