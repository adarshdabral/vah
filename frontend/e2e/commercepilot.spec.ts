import { test, expect } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const fixtures = path.resolve(__dirname, '../../tests/fixtures')

test('workspace upload, dashboard, chat, replacement, mobile nav', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Bring your commerce data to ')).toBeVisible()

  // upload known fixture
  await page.locator('input[type=file]').setInputFiles(path.join(fixtures, 'known_sales.csv'))
  await expect(page.getByText('Column mapping')).toBeVisible()
  await page.getByRole('button', { name: /Upload & Activate Dataset/i }).click()
  await expect(page.getByText('Dataset activated')).toBeVisible({ timeout: 30000 })

  // dashboard reflects known fixture
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await expect(page.getByText('Business performance at a ')).toBeVisible()
  await expect(page.getByText('$850.00').first()).toBeVisible({ timeout: 15000 })

  // chat streams grounded answer
  await page.getByRole('link', { name: 'AI Analyst' }).click()
  await expect(page.getByText('Ask questions with ')).toBeVisible()
  await page.getByPlaceholder('Ask about revenue').fill('What is my total revenue?')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText('$850.00', { exact: false }).first()).toBeVisible({ timeout: 30000 })

  // replacement dataset
  await page.getByRole('link', { name: 'Data Workspace' }).click()
  await page.locator('input[type=file]').setInputFiles(path.join(fixtures, 'replacement_sales.csv'))
  await expect(page.getByText('Column mapping')).toBeVisible()
  await page.getByRole('button', { name: /Upload & Activate Dataset/i }).click()
  await expect(page.getByText('Dataset activated')).toBeVisible({ timeout: 30000 })

  await page.getByRole('link', { name: 'Dashboard' }).click()
  await expect(page.getByText('$999.00').first()).toBeVisible({ timeout: 30000 })
  await expect(page.getByText('$850.00')).toHaveCount(0)

  // mobile responsiveness/navigation smoke
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('link', { name: 'Data Workspace' }).click()
  await expect(page.getByText('Bring your commerce data to ')).toBeVisible()
  await page.getByRole('link', { name: 'AI Analyst' }).click()
  await expect(page.getByText('Ask questions with ')).toBeVisible()
})
