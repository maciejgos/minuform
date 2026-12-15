import { expect, test } from "@playwright/test";

test("manual entries omit task selection while historical edits preserve attribution", async ({ page }) => {
  await page.goto("/#entry-tasks");
  await page.getByRole("button", { name: "Add manual entry" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: /task/i })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save entry" }).click();
  const command = page.getByLabel("Entry command");
  await expect(command).toContainText('"action":"add_entry"');
  await expect(command).toContainText('"taskId":null');

  await page.getByRole("button", { name: "Edit historical entry" }).click();
  await expect(dialog.getByText("Historical task · Design")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /task/i })).toHaveCount(0);
  await dialog.getByLabel("Description (optional)").fill("Updated design notes");
  await dialog.getByRole("button", { name: "Save entry" }).click();
  await expect(command).toContainText('"action":"edit_entry"');
  await expect(command).toContainText('"taskId":"legacy-task"');
});

test("keeping a stale edit retains its original project and task", async ({ page }) => {
  await page.goto("/#entry-task-conflict");
  await page.getByRole("button", { name: "Edit historical entry" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Description (optional)").fill("Updated design notes");
  await dialog.getByRole("button", { name: "Save entry" }).click();
  await dialog.getByRole("button", { name: "Keep my draft and use this version" }).click();
  await expect(dialog.getByText("Historical task · Design")).toBeVisible();
  await dialog.getByRole("button", { name: "Save entry" }).click();
  await expect.poll(async () => JSON.parse((await page.getByLabel("Entry command").textContent()) ?? "{}")).toMatchObject({
    action: "edit_entry",
    expectedVersion: 2,
    projectId: "project-0",
    taskId: "legacy-task",
    description: "Updated design notes",
  });
});
