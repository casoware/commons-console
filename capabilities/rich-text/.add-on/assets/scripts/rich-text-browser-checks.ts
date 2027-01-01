import { expect, type Page } from '@playwright/test';
export async function verifyRichText(page: Page) {
	const editor = page.getByRole('region', { name: 'Editor' }).locator('[contenteditable="true"]');
	await expect(editor).toHaveText('Hello rich text', { timeout: 20_000 });
	await editor.fill('Edited document');
	await expect(page.getByRole('region', { name: 'Preview' })).toHaveText('Edited document');
	await expect(page.getByLabel('Saved document')).toContainText('Edited document');
	// Without the optional diagram package the source stays and the editor says so.
	await editor.press('End');
	await editor.press('Enter');
	await editor.pressSequentially('```mermaid ');
	await editor.pressSequentially('graph TD');
	await expect(page.getByRole('alert')).toHaveText('This Mermaid diagram could not be rendered.');
	await expect(page.getByLabel('Saved document')).toContainText('graph TD');
}
