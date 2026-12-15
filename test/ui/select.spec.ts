import { test, expect } from "@playwright/test";

test("keyboard selection, empty optional values, FormData and reset", async ({ page }) => {
  await page.goto("/");
  const project = page.getByRole("button", { name: / Project$/ });
  await project.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("g");
  await page.keyboard.press("Enter");
  await expect(project).toContainText("Growth");
  await expect(project).toBeFocused();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByLabel("Saved values")).toHaveText('{"project":"growth"}');
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(project).toContainText("Choose a project");
  const controlled = page.getByRole("button", { name: /Controlled project$/ });
  await controlled.click();
  await page.getByRole("option", { name: "Architecture", exact: true }).click();
  await expect(page.getByLabel("Controlled value")).toHaveText("architecture");
  await controlled.click();
  await page.getByRole("option", { name: "All projects", exact: true }).click();
  await expect(page.getByLabel("Controlled value")).toBeEmpty();
});

test("required selection focuses the visible trigger; disabled fieldsets stay disabled", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByLabel("Saved values")).toBeEmpty();
  await expect(page.getByRole("button", { name: / Project$/ })).toBeFocused();
  await expect(page.getByRole("button", { name: /Busy project$/ })).toBeDisabled();
});

test("dropdown works inside a native modal and preserves submitted client", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Edit project", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const client = dialog.getByRole("button", { name: / Client$/ });
  await client.click();
  const option = page.getByRole("option", { name: "Northstar", exact: true });
  await expect(option).toBeVisible();
  await option.click();
  await expect(client).toBeFocused();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByLabel("Saved values")).toContainText('"clientId":"client"');
});

for (const theme of ["light", "dark"]) for (const width of [390, 1280]) {
  test(`History and Reports dropdowns: ${theme}, ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const screen of ["history", "reports"]) {
      await page.goto(`/#${screen}`);
      await page.reload();
      await page.evaluate(theme => document.documentElement.dataset.appearance = theme, theme);
      const project = page.getByRole("button", { name: / Project$/ });
      await expect(project).toBeVisible();
      await project.click();
      await expect(page.getByRole("listbox")).toBeVisible();
      await page.screenshot({ path: `test-results/${screen}-menu-${theme}-${width}.png`, fullPage: true });
      await page.getByRole("option", { name: "Architecture", exact: true }).click();
      await expect(project).toContainText("Architecture");
      await project.click();
      await page.keyboard.press("Escape");
      await expect(project).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/${screen}-${theme}-${width}.png`, fullPage: true });
    }
  });
}


test("Settings preserves device-zone selection and saves defaults through FormData", async ({ page }) => {
  await page.goto("/#/settings/workspaces");
  const zone = page.getByRole("button", { name: / Time zone$/ });
  await expect(zone).toContainText("Pacific/Auckland");
  await page.getByRole("button", { name: /Select device time zone/ }).click();
  await expect(zone).toContainText("UTC");
  await expect(zone).toBeFocused();
  await zone.click();
  await page.keyboard.type("Europe/Warsaw");
  await page.keyboard.press("Enter");
  await expect(zone).toContainText("Europe/Warsaw");
  await page.getByRole("button", { name: "Save workspace defaults", exact: true }).click();
  await expect(zone).toContainText("Europe/Warsaw");
  await page.reload();
  await page.getByRole("link", { name: "General", exact: true }).click();
  const appearance = page.getByRole("button", { name: / Appearance$/ });
  await appearance.click();
  await page.getByRole("option", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
});


test("Today focuses project selection and restores focus on cancel", async ({ page }) => {
  await page.goto("/#today");
  const choose = page.getByRole("button", { name: "Choose project", exact: true });
  await choose.click();
  const project = page.getByRole("button", { name: / Project$/ });
  await expect(project).toBeFocused();
  await project.press("ArrowDown");
  await page.getByRole("option", { name: /Architecture/ }).click();
  await expect(project).toContainText("Architecture");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(choose).toBeFocused();
});
